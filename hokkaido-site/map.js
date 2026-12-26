(() => {
  const section = document.querySelector('.trip-map');
  const daySelect = section.querySelector('.map-day');
  const days = Object.keys(tripDays);
  let day = section.dataset.day;
  let stops = [];
  let visibleStops = [];
  let selected = null;
  let map;
  let pins;
  let userMarker;

  if (daySelect) {
    for (const date of days) {
      daySelect.add(new Option(`1/${date}・${tripDays[date].title}`, date));
    }
    daySelect.value = day;
    daySelect.addEventListener('change', () => {
      day = daySelect.value;
      showDay();
    });
  }

  section.insertAdjacentHTML('beforeend', `
    <div class="map-areas" role="group" aria-label="篩選地區"></div>
    <div class="map-layout">
      <div class="map-view">
        <div class="map-canvas" role="region" aria-label="互動景點地圖"></div>
        <div class="map-tools">
          <button type="button" class="map-reset">重看全圖</button>
          <button type="button" class="map-locate">我的位置</button>
        </div>
        <p class="map-status" role="status"></p>
        <p class="map-offline" hidden>街道底圖暫時無法載入，可從清單開啟 Google 地圖。</p>
      </div>
      <div class="map-directory">
        <div class="map-caption"><strong aria-live="polite"></strong><a hidden>當日行程 →</a></div>
        <ol class="map-list" aria-label="地點清單"></ol>
      </div>
    </div>
    <p class="map-note"></p>`);

  const canvas = section.querySelector('.map-canvas');
  const filters = section.querySelector('.map-areas');
  const list = section.querySelector('.map-list');
  const status = section.querySelector('.map-status');
  const locate = section.querySelector('.map-locate');
  const dayLink = section.querySelector('.map-caption a');
  const note = section.querySelector('.map-note');

  function showDay() {
    const dates = day === 'all' ? days : [day];
    const byId = new Map();
    for (const date of dates) {
      for (const [region, ids] of Object.entries(tripDays[date].areas)) {
        for (const id of ids) {
          if (byId.has(id)) continue;
          const [name, lat, lng, hint, destination] = tripPlaces[id];
          const district = day === 'all' && date === '15' ? '函館' : region;
          const coords = [lat, lng];
          byId.set(id, {
            id, name, coords, hint, region: district,
            number: byId.size + 1,
            area: day === 'all' ? (lat > 40 ? '北海道' : '千葉') : region,
            maps: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(coords.join(',')),
            directions: 'https://www.google.com/maps/dir/?api=1&destination=' +
              encodeURIComponent(destination || coords.join(','))
          });
        }
      }
    }
    stops = [...byId.values()];
    dayLink.hidden = !daySelect || day === 'all';
    if (!dayLink.hidden) dayLink.href = `pages/jan-${day}.html`;
    note.textContent = day === 'all'
      ? '1/13 雪樂園與集合點以一日團訂單為準。'
      : tripDays[day].note || '';

    filters.replaceChildren();
    for (const name of new Set(['', ...stops.map(stop => stop.area)])) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name || (day === 'all' ? '全程' : '全日');
      button.dataset.area = name;
      button.addEventListener('click', () => showArea(name));
      filters.append(button);
    }
    showArea('');
  }

  function showArea(area) {
    visibleStops = stops.filter(stop => !area || stop.area === area);
    for (const button of filters.children) {
      button.setAttribute('aria-pressed', button.dataset.area === area);
    }
    section.querySelector('.map-caption strong').textContent = `${visibleStops.length} 個地點`;
    list.innerHTML = visibleStops.map(stop => `
      <li>
        <button type="button" data-stop="${stop.id}" aria-label="在地圖上查看${stop.name}">
          <span class="stop-number">${stop.number}</span>
          <span>${stop.name}<small>${[stop.region, stop.hint].filter(Boolean).join(' · ')}</small></span>
        </button>
        <a href="${stop.directions}" target="_blank" rel="noopener" aria-label="用 Google 地圖導航至${stop.name}">導航</a>
      </li>`).join('');
    list.scrollTop = 0;
    if (map) resetMap();
  }

  // Group nearby markers in screen pixels so even adjacent shops can be selected at street level.
  function groupsAtZoom() {
    const groups = [];
    for (const stop of visibleStops) {
      const items = [stop];
      let center = map.project(stop.coords);
      // Moving the centroid can bring a second cluster into the same tap target.
      let index = groups.findIndex(group => group.center.distanceTo(center) < 49);
      while (index !== -1) {
        const [near] = groups.splice(index, 1);
        items.push(...near.items);
        const weight = near.items.length / items.length;
        center = center.add(near.center.subtract(center).multiplyBy(weight));
        index = groups.findIndex(group => group.center.distanceTo(center) < 49);
      }
      groups.push({ center, items });
    }
    return groups;
  }

  function groupName(items) {
    const regions = new Set(items.map(stop => stop.region));
    if (regions.size === 1) return items[0].region;
    if (day === '15') return '函館';
    if (items.every(stop => stop.coords[0] < 40)) return '千葉';
    return '北海道';
  }

  function drawPins() {
    pins.clearLayers();
    for (const { center, items } of groupsAtZoom()) {
      const stop = items[0];
      const grouped = items.length > 1;
      const name = grouped ? groupName(items) : stop.name;
      const title = grouped ? `放大${name}的 ${items.length} 個地點` : name;
      const active = items.includes(selected);
      const marker = L.marker(map.unproject(center), {
        title, zIndexOffset: active ? 1000 : 0,
        icon: L.divIcon({
          className: 'trip-pin' + (grouped ? ' is-group' : '') + (active ? ' is-active' : ''),
          iconSize: [44, 44],
          html: `<span>${grouped ? items.length + ' 處' : stop.number}</span>`
        })
      }).addTo(pins);
      marker.getElement().setAttribute('aria-label', title);
      marker.bindTooltip(name, {
        permanent: true, direction: 'top', offset: [0, -19], className: 'place-label'
      });
      marker.on('click', () => {
        if (grouped) {
          map.closePopup();
          const bounds = L.latLngBounds(items.map(item => item.coords));
          const zoom = map.getBoundsZoom(bounds, false, [100, 100]);
          map.setView(bounds.getCenter(), Math.max(map.getZoom() + 1, zoom), { animate: false });
        } else {
          focusStop(stop);
        }
      });
    }
    hideOverlaps();
  }

  // Keep the pins clickable and omit labels that would obscure another stop.
  function hideOverlaps() {
    const bounds = canvas.getBoundingClientRect();
    const occupied = Array.from(canvas.querySelectorAll('.trip-pin, .leaflet-control'),
      node => node.getBoundingClientRect());
    for (const label of canvas.querySelectorAll('.place-label')) {
      const box = label.getBoundingClientRect();
      const blocked = box.left < bounds.left || box.right > bounds.right ||
        box.top < bounds.top || box.bottom > bounds.bottom ||
        occupied.some(rect => box.left < rect.right && box.right > rect.left &&
          box.top < rect.bottom && box.bottom > rect.top);
      label.classList.toggle('is-obscured', blocked);
      if (!blocked) occupied.push(box);
    }
  }

  function resetMap() {
    map.closePopup();
    status.textContent = '';
    map.fitBounds(visibleStops.map(stop => stop.coords), {
      paddingTopLeft: [65, 61], paddingBottomRight: [35, 45], maxZoom: 16, animate: false
    });
    drawPins();
  }

  function focusStop(stop) {
    if (!map) initialize();
    if (!map) return;
    map.closePopup();
    selected = stop;
    const row = list.querySelector(`[data-stop="${stop.id}"]`);
    row.setAttribute('aria-current', 'location');
    list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
    const neighbours = visibleStops.filter(other => other !== stop);
    let zoom = 16;
    while (zoom < 19 && neighbours.some(other =>
      map.project(stop.coords, zoom).distanceTo(map.project(other.coords, zoom)) < 55)) zoom++;
    map.setView(stop.coords, zoom, { animate: false });
    drawPins();
    const gps = stop.coords.map(value => value.toFixed(5)).join(', ');
    L.popup({ offset: [0, -16], maxWidth: 230, minWidth: 180, autoPanPadding: [14, 14] })
      .setLatLng(stop.coords)
      .setContent(`<strong>${stop.name}</strong>
        <small>${stop.hint || stop.region}</small>
        <span class="map-gps">${gps}</span>
        <div class="map-actions">
          <a href="${stop.maps}" target="_blank" rel="noopener">Google 地圖</a>
          <a href="${stop.directions}" target="_blank" rel="noopener">導航</a>
        </div>`)
      .openOn(map);
  }

  function initialize() {
    if (map) return;
    if (!window.L) {
      canvas.textContent = '地圖載入失敗，請使用清單中的導航連結。';
      section.querySelector('.map-tools').hidden = true;
      return;
    }
    map = L.map(canvas, {
      minZoom: 3, maxZoom: 19, scrollWheelZoom: false, zoomControl: false,
      zoomAnimation: false, markerZoomAnimation: false
    });
    L.control.zoom({ zoomInTitle: '放大', zoomOutTitle: '縮小' }).addTo(map);
    L.control.scale({ imperial: false, maxWidth: 75 }).addTo(map);
    pins = L.layerGroup().addTo(map);
    resetMap();
    map.on('zoomend', drawPins);
    map.on('moveend', hideOverlaps);
    map.on('popupclose', () => {
      selected = null;
      list.querySelector('[aria-current]')?.removeAttribute('aria-current');
      drawPins();
    });
    // Retain a coastline behind the tiles for the cross-island overview on slow connections.
    if (typeof japanOutline !== 'undefined') {
      map.createPane('coast').style.zIndex = 150;
      const coast = L.geoJSON(japanOutline, {
        pane: 'coast', interactive: false, color: '#93b7ac', weight: 1,
        fillColor: '#f6f5e9', fillOpacity: 1
      });
      function toggleCoast() {
        if (map.getZoom() <= 9) coast.addTo(map);
        else coast.remove();
      }
      map.on('zoomend', toggleCoast);
      toggleCoast();
    }
    const offline = section.querySelector('.map-offline');
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    });
    tiles.on('load', () => {
      offline.hidden = Boolean(canvas.querySelector('.leaflet-tile-loaded'));
    });
    tiles.addTo(map);
  }

  list.addEventListener('click', event => {
    const button = event.target.closest('[data-stop]');
    if (!button) return;
    focusStop(visibleStops.find(stop => stop.id === button.dataset.stop));
    const rect = canvas.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) canvas.scrollIntoView({ block: 'center' });
  });

  for (const link of document.querySelectorAll('.show-place')) {
    link.addEventListener('click', () => {
      const stop = stops.find(item => item.id === link.dataset.place);
      if (!visibleStops.includes(stop)) showArea(stop.area);
      focusStop(stop);
    });
  }

  section.querySelector('.map-reset').addEventListener('click', () => {
    initialize();
    if (map) resetMap();
  });

  locate.addEventListener('click', () => {
    initialize();
    if (!map) return;
    if (!navigator.geolocation) {
      status.textContent = '瀏覽器不支援定位，請從地點清單開啟導航。';
      return;
    }
    locate.disabled = true;
    status.textContent = '正在取得位置…';
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      locate.disabled = false;
      map.closePopup();
      const here = [coords.latitude, coords.longitude];
      if (userMarker) userMarker.remove();
      userMarker = L.circleMarker(here, {
        radius: 9, color: 'white', weight: 3, fillColor: '#2367da', fillOpacity: 1
      }).addTo(map).bindTooltip('我的位置', { permanent: true, direction: 'top' });
      map.setView(here, 15, { animate: false });
      status.textContent = '已標出目前位置。';
    }, () => {
      locate.disabled = false;
      status.textContent = '無法取得位置，請確認定位權限或直接點選導航。';
    }, { timeout: 10000, maximumAge: 30000 });
  });

  showDay();
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        initialize();
      }
    }, { rootMargin: '250px' });
    observer.observe(section);
  } else {
    initialize();
  }
})();
