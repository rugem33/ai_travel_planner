/*
  TRAIVEL core frontend utilities
  - Global state management via localStorage
  - Sample data fallbacks
  - API helpers for airports
*/
(function(){
  const STORAGE_KEY = 'traivelState';

  function readState(){
    try{
      const raw = localStorage.getItem(STORAGE_KEY);
      if(raw){ return JSON.parse(raw); }
    }catch(_){ /* ignore */ }
    return {
      search: {
        departAirport: '',
        arrivalAirport: '',
        pax: 1,
        departDate: '',
        returnDate: '',
        arrivalLat: null,
        arrivalLng: null
      },
      flight: { outbound: null, inbound: null },
      hotels: [],
      activities: [],
      attractions: [],
    restaurants: [],
      itinerary: { generatedAt: null, columns: [], htmlSnapshot: '', meta: null }
    };
  }

  function writeState(next){
    try{
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }catch(_){ /* ignore */ }
  }

  async function fetchAirports(keyword){
    const params = new URLSearchParams();
    if(typeof keyword === 'string' && keyword.trim()){
      params.set('q', keyword.trim());
    }
    const url = '/api/travel/airports' + (params.toString() ? `?${params.toString()}` : '');
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if(!res.ok){ throw new Error(`HTTP ${res.status}`); }
    const payload = await res.json();
    return Array.isArray(payload?.data) ? payload.data : [];
  }

  const sample = {
    airports: [
      { code: 'ICN', name: 'Incheon Intl', city: 'Seoul', country: 'Korea' },
      { code: 'GMP', name: 'Gimpo Intl', city: 'Seoul', country: 'Korea' },
      { code: 'PUS', name: 'Gimhae Intl', city: 'Busan', country: 'Korea' },
      { code: 'CJU', name: 'Jeju Intl', city: 'Jeju', country: 'Korea' },
      { code: 'NRT', name: 'Narita Intl', city: 'Tokyo', country: 'Japan' },
      { code: 'HND', name: 'Haneda', city: 'Tokyo', country: 'Japan' },
      { code: 'JFK', name: 'John F. Kennedy Intl', city: 'New York', country: 'USA' },
      { code: 'LAX', name: 'Los Angeles Intl', city: 'Los Angeles', country: 'USA' }
    ],
    flights: [
      { airline: 'KE', code: 'KE123', from: 'ICN', to: 'NRT', depart: '09:10', arrive: '11:30', price: 185000 },
      { airline: 'OZ', code: 'OZ456', from: 'GMP', to: 'HND', depart: '13:20', arrive: '15:35', price: 172000 },
      { airline: 'JL', code: 'JL789', from: 'ICN', to: 'HND', depart: '18:40', arrive: '20:55', price: 214000 }
    ]
  };

  // Expand sample flights to support paging UI (20+ items)
  for(let i = 0; i < 30; i++){
    const base = sample.flights[i % sample.flights.length];
    sample.flights.push(Object.assign({}, base, {
      code: `${base.code}-${i+1}`,
      price: Number(base.price || 0) + (i * 3500)
    }));
  }

  const Traivel = {
    getState: () => readState(),
    setState: (next) => { writeState(next); return next; },
    updateSection: (key, value) => {
      const state = readState();
      state[key] = value;
      writeState(state);
      return state;
    },
    clear: () => { try{ localStorage.removeItem(STORAGE_KEY); }catch(_){ } },
    fetchAirports,
    sample
  };

  window.Traivel = Traivel;
})();
(function(global){
  const STORAGE_KEY = 'traivel.state.v1';
  const defaultState = {
    search: {
      departAirport: '',
      arrivalAirport: '',
      pax: 1,
      departDate: '',
      returnDate: '',
      arrivalLat: null,
      arrivalLng: null
    },
    flight: { outbound: null, inbound: null },
    hotels: [],
    activities: [],
    attractions: [],
    restaurants: [],
    itinerary: {
      generatedAt: null,
      columns: [],
      htmlSnapshot: '',
      meta: null
    },
    user: null
  };

  const defaultAirports = [
    { code: 'ICN', name: '인천국제공항', city: '서울' },
    { code: 'GMP', name: '김포국제공항', city: '서울' },
    { code: 'CJU', name: '제주국제공항', city: '제주' },
    { code: 'NRT', name: '나리타국제공항', city: '도쿄' },
    { code: 'HND', name: '하네다국제공항', city: '도쿄' },
    { code: 'KIX', name: '간사이국제공항', city: '오사카' },
    { code: 'FUK', name: '후쿠오카공항', city: '후쿠오카' },
    { code: 'LHR', name: '히드로공항', city: '런던' },
    { code: 'JFK', name: '존F.케네디공항', city: '뉴욕' },
    { code: 'SFO', name: '샌프란시스코공항', city: '샌프란시스코' }
  ];
  let airportCache = defaultAirports.map(deepClone);
  function normalizeAirport(entry){
    if(!entry || typeof entry !== 'object') return null;
    const code = String(entry.code || '').trim().toUpperCase();
    const name = String(entry.name || '').trim();
    const city = String(entry.city || entry.municipality || '').trim();
    if(!code || !name) return null;
    return { code, name, city };
  }

  function setAirports(list){
    if(!Array.isArray(list) || !list.length){
      airportCache = defaultAirports.map(deepClone);
      return getAirports();
    }
    const mapped = list
      .map(normalizeAirport)
      .filter(Boolean)
      .sort((a, b) => a.code.localeCompare(b.code, 'en'));
    if(mapped.length){
      const deduped = [];
      const seen = new Set();
      mapped.forEach(item => {
        if(!seen.has(item.code)){
          seen.add(item.code);
          deduped.push(item);
        }
      });
      airportCache = deduped;
    }else{
      airportCache = defaultAirports.map(deepClone);
    }
    return getAirports();
  }

  function getAirports(){
    return airportCache.map(deepClone);
  }

  async function fetchAirportsFromAPI(){
    try{
      const res = await fetch('/api/travel/airports', { headers: { Accept: 'application/json' } });
      if(!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if(payload && Array.isArray(payload.data)){
        setAirports(payload.data);
      }
    }catch(err){
      console.warn('traivel: failed to fetch airports from api', err);
      if(!airportCache.length){
        setAirports(defaultAirports);
      }
    }
    return getAirports();
  }

  const sampleFlights = [
    { airline: 'TRAIVEL AIR', code: 'TR101', from: 'ICN', to: 'NRT', depart: '09:00', arrive: '11:30', price: 120000 },
    { airline: 'TRAIVEL AIR', code: 'TR203', from: 'ICN', to: 'NRT', depart: '12:10', arrive: '14:40', price: 135000 },
    { airline: 'TR STAR', code: 'TS330', from: 'GMP', to: 'CJU', depart: '07:40', arrive: '08:45', price: 68000 },
    { airline: 'TR STAR', code: 'TS901', from: 'ICN', to: 'KIX', depart: '18:10', arrive: '20:40', price: 198000 },
    { airline: 'AeroWind', code: 'AW455', from: 'ICN', to: 'HND', depart: '06:30', arrive: '08:50', price: 154000 },
    { airline: 'AeroWind', code: 'AW456', from: 'HND', to: 'ICN', depart: '20:30', arrive: '22:40', price: 162000 },
    { airline: 'SkyNorth', code: 'SN778', from: 'ICN', to: 'CJU', depart: '15:20', arrive: '16:30', price: 74000 },
    { airline: 'Global Wings', code: 'GW300', from: 'ICN', to: 'JFK', depart: '10:30', arrive: '10:50', price: 820000 }
  ];

  const sampleHotels = [
    { name: '트래이벨 호텔', area: '도심', city: '도쿄', checkin: '15:00', checkout: '11:00', rating: 4.6, price: 98000 },
    { name: '하버 뷰', area: '해변', city: '도쿄', checkin: '14:00', checkout: '10:00', rating: 4.8, price: 128000 },
    { name: '포레스트 인', area: '숲속', city: '제주', checkin: '16:00', checkout: '11:00', rating: 4.2, price: 76000 },
    { name: '시티 라운지', area: '도심', city: '오사카', checkin: '15:00', checkout: '12:00', rating: 4.4, price: 112000 },
    { name: '리버 파크', area: '강변', city: '뉴욕', checkin: '15:00', checkout: '11:00', rating: 4.7, price: 245000 }
  ];
  // Expand sample hotels to test pagination
  for(let i=0; i<20; i++){
    const base = sampleHotels[i % sampleHotels.length];
    sampleHotels.push(Object.assign({}, base, { name: base.name + ' ' + (i+1), hotelId: 'sample-h-'+i }));
  }

  const sampleAttractions = [
    { name: '국립박물관', area: '도심', city: '도쿄', category: '박물관', popular: 92, smoking: 'no' },
    { name: '스카이 쇼핑몰', area: '강변', city: '도쿄', category: '쇼핑', popular: 78, smoking: 'no' },
    { name: '선셋 파크', area: '해변', city: '도쿄', category: '자연', popular: 88, smoking: 'yes' },
    { name: '고성 유적지', area: '교외', city: '제주', category: '유적', popular: 85, smoking: 'no' },
    { name: '오사카 성', area: '도심', city: '오사카', category: '유적', popular: 94, smoking: 'no' },
    { name: '리버 워크', area: '강변', city: '뉴욕', category: '자연', popular: 90, smoking: 'no' }
  ];
  // Expand sample attractions
  for(let i=0; i<20; i++){
    const base = sampleAttractions[i % sampleAttractions.length];
    sampleAttractions.push(Object.assign({}, base, { name: base.name + ' ' + (i+1), id: 'sample-a-'+i }));
  }

  const sampleRestaurants = [
    { name: '스시 하나', area: '도심', city: '도쿄', category: '일식', rating: 4.7, smoking: 'no', late: 'yes', opening: '11:30', closing: '23:30' },
    { name: '제주 고기국수', area: '교외', city: '제주', category: '한식', rating: 4.4, smoking: 'no', late: 'no', opening: '10:00', closing: '21:30' },
    { name: '카페 미도리', area: '도심', city: '도쿄', category: '카페', rating: 4.6, smoking: 'yes', late: 'no', opening: '08:00', closing: '20:00' },
    { name: '트라토리아 루나', area: '강변', city: '도쿄', category: '양식', rating: 4.8, smoking: 'no', late: 'yes', opening: '12:00', closing: '02:00' },
    { name: '소바 이즈미', area: '도심', city: '오사카', category: '일식', rating: 4.5, smoking: 'no', late: 'yes', opening: '11:00', closing: '01:30' }
  ];
  // Expand sample restaurants
  for(let i=0; i<20; i++){
    const base = sampleRestaurants[i % sampleRestaurants.length];
    sampleRestaurants.push(Object.assign({}, base, { name: base.name + ' ' + (i+1), id: 'sample-r-'+i }));
  }

  function deepClone(obj){ return JSON.parse(JSON.stringify(obj)); }

  function load(){
    try{
      const raw = localStorage.getItem(STORAGE_KEY);
      if(!raw) return deepClone(defaultState);
      const parsed = JSON.parse(raw);
      return Object.assign(deepClone(defaultState), parsed);
    }catch(err){
      console.warn('traivel: failed to load state', err);
      return deepClone(defaultState);
    }
  }

  function save(state){
    try{
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }catch(err){
      console.warn('traivel: failed to save state', err);
    }
  }

  let state = load();

  function getState(){
    return deepClone(state);
  }

  function setState(updater){
    const next = typeof updater === 'function' ? updater(deepClone(state)) : updater;
    state = Object.assign(deepClone(state), next);
    save(state);
    return getState();
  }

  function updateSection(section, value){
    return setState(prev => {
      prev[section] = deepClone(value);
      return prev;
    });
  }

  function pushToList(section, item, matcher){
    return setState(prev => {
      const list = Array.isArray(prev[section]) ? prev[section] : [];
      const filtered = matcher ? list.filter(x => !matcher(x)) : list;
      filtered.push(deepClone(item));
      prev[section] = filtered;
      return prev;
    });
  }

  function removeFromList(section, matcher){
    return setState(prev => {
      if(!Array.isArray(prev[section])) return prev;
      prev[section] = prev[section].filter(item => !matcher(item));
      return prev;
    });
  }

  function clear(){
    state = deepClone(defaultState);
    save(state);
  }

  function timeToMinutes(time){
    if(!time) return 0;
    const [h,m] = time.split(':').map(Number);
    return h * 60 + m;
  }

  function minutesToTime(mins){
    const h = String(Math.floor(mins / 60)).padStart(2, '0');
    const m = String(mins % 60).padStart(2, '0');
    return `${h}:${m}`;
  }

  function parseDate(s){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(s||'')) return null;
    const [y,m,d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function formatDate(date){
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function enumerateDates(fromStr, toStr){
    const start = parseDate(fromStr);
    const end = parseDate(toStr);
    if(!start || !end || end < start) return [];
    const dates = [];
    const cursor = new Date(start);
    while(cursor <= end){
      dates.push(formatDate(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return dates;
  }

  function findCityByAirport(code){
    const airport = airportCache.find(a => a.code === code);
    return airport ? airport.city : '';
  }

  function generateTransportBetween(a, b){
    const modes = [
      { mode: '도보', minutes: 10 },
      { mode: '지하철', minutes: 18 },
      { mode: '자동차', minutes: 25 },
      { mode: '버스', minutes: 22 },
      { mode: '열차', minutes: 35 }
    ];
    const seed = (a?.name || '').length + (b?.name || '').length;
    return modes[seed % modes.length];
  }

  function computeItinerary(){
    const current = getState();
    const { search, flight, hotels, attractions, restaurants, activities } = current;
    const dates = enumerateDates(search.departDate, search.returnDate);
    if(!dates.length){
      return [];
    }

    const slotsByDate = dates.map(date => ({ date, items: [] }));

    // create base timeline from activities (start/end times per date)
    const activityMap = new Map(activities.map(act => [act.date, act]));

    const itineraryItems = [];
    const attrQueue = [...attractions];
    const restQueue = [...restaurants];

    slotsByDate.forEach(slot => {
      const act = activityMap.get(slot.date);
      const start = timeToMinutes(act?.start || '09:00');
      const end = timeToMinutes(act?.end || '18:00');
      const duration = Math.max(end - start, 120);
      const chunk = Math.floor(duration / 3);
      let cursor = start;

      // assign attraction, restaurant, attraction pattern
      const dayItems = [];
      if(attrQueue.length){
        const attr = attrQueue.shift();
        dayItems.push({
          type: 'item',
          category: '관광지',
          name: attr.name,
          time: `${minutesToTime(cursor)} ~ ${minutesToTime(cursor + chunk)}`
        });
        cursor += chunk;
      }
      if(restQueue.length){
        const rest = restQueue.shift();
        dayItems.push({
          type: 'item',
          category: '식당',
          name: rest.name,
          time: `${minutesToTime(cursor)} ~ ${minutesToTime(cursor + Math.min(chunk, 90))}`
        });
        cursor += Math.min(chunk, 90);
      }
      if(attrQueue.length){
        const attr = attrQueue.shift();
        dayItems.push({
          type: 'item',
          category: '관광지',
          name: attr.name,
          time: `${minutesToTime(cursor)} ~ ${minutesToTime(Math.min(end, cursor + chunk))}`
        });
        cursor = Math.min(end, cursor + chunk);
      }

      // add hotel at end if available
      if(hotels.length){
        const hotel = hotels[Math.min(hotels.length - 1, slotsByDate.indexOf(slot))] || hotels[0];
        dayItems.push({
          type: 'item',
          category: '숙소',
          name: hotel.name,
          time: `${minutesToTime(Math.max(cursor, end - 600))} ~ ${minutesToTime(end)}`
        });
      }

      slot.items = insertTransport(dayItems);
      itineraryItems.push(...slot.items);
    });

    return slotsByDate;
  }

  function insertTransport(items){
    if(!items.length) return items;
    const result = [];
    items.forEach((item, idx) => {
      result.push(item);
      if(idx < items.length - 1){
        result.push({ type: 'transport', ...generateTransportBetween(item, items[idx+1]) });
      }
    });
    return result;
  }

  function saveItinerary(columns, htmlSnapshot, meta){
    return setState(prev => {
      prev.itinerary = {
        generatedAt: new Date().toISOString(),
        columns: deepClone(columns),
        htmlSnapshot: htmlSnapshot || prev.itinerary?.htmlSnapshot || '',
        meta: meta || prev.itinerary?.meta || null
      };
      return prev;
    });
  }

  const api = {
    STORAGE_KEY,
    getState,
    setState,
    updateSection,
    pushToList,
    removeFromList,
    clear,
    timeToMinutes,
    minutesToTime,
    parseDate,
    formatDate,
    enumerateDates,
    findCityByAirport,
    computeItinerary,
    saveItinerary,
    sample: {
      get airports(){ return getAirports(); },
      flights: sampleFlights,
      hotels: sampleHotels,
      attractions: sampleAttractions,
      restaurants: sampleRestaurants
    },
    fetchAirports: fetchAirportsFromAPI,
    getAirports,
    setAirports
  };

  global.Traivel = api;
})(window);
