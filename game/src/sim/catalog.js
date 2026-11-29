// Каталог объектов противника: сигнатуры для всех типов сенсоров.
// Все обозначения вымышленные.
//
// emitters: type — search|fc|comms|datalink|beacon|jammer|air
//   band, f (ГГц), prf (Гц), scan (с), duty — доля времени в эфире,
//   pwr — заметность для нашей РТР, det — дальность обнаружения цели ЭПР 1 м² (км)
// ir — тепловая сигнатура, eo — заметность в оптике, sar — отражение для РСА
// esmClass/sarClass/eoClass — то, что видит соответствующий сенсор

export const KINDS = {
  ew_radar: {
    name: 'РЛС дальнего обнаружения «Горизонт»', short: 'РЛС ДО', cat: 'ad', value: 3,
    emitters: [{ type: 'search', band: 'VHF', f: 0.17, prf: 310, scan: 10, duty: 0.95, pwr: 1.0, det: 210, vhf: true }],
    ir: 0.35, eo: 0.6, sar: 0.8,
    esmClass: 'РЛС обзора, метровый диапазон', sarClass: 'антенный пост, 2–3 машины', eoClass: 'РЛС с решётчатой антенной',
  },
  ew_radar2: {
    name: 'Мобильная РЛС «Небосвод»', short: 'РЛС-М', cat: 'ad', value: 3, mobile: true,
    emitters: [{ type: 'search', band: 'L', f: 1.3, prf: 520, scan: 6, duty: 0.8, pwr: 0.8, det: 170 }],
    ir: 0.45, eo: 0.5, sar: 0.7,
    esmClass: 'РЛС обзора, дециметровый диапазон', sarClass: 'колёсная техника с антенной', eoClass: 'мобильная РЛС на шасси',
  },
  sam_lr: {
    name: 'ЗРК большой дальности «Купол-М»', short: 'ЗРК БД', cat: 'ad', value: 5,
    emitters: [
      { type: 'search', band: 'S', f: 3.1, prf: 900, scan: 5, duty: 0.7, pwr: 0.9, det: 150 },
      { type: 'fc', band: 'X', f: 9.4, prf: 4200, scan: 0, duty: 0.06, pwr: 0.6, det: 110 },
    ],
    threat: { range: 125, maxAltFt: 82000, minAltFt: 1500, missiles: 8, pk: 0.42, speed: 1.35 },
    ir: 0.55, eo: 0.55, sar: 0.85,
    esmClass: 'РЛС обзора S + РЛС подсвета X', sarClass: '6–8 пусковых, командная машина', eoClass: 'позиция ЗРК: пусковые установки',
  },
  sam_mr: {
    name: 'ЗРК средней дальности «Кедр»', short: 'ЗРК СД', cat: 'ad', value: 4, mobile: true,
    emitters: [{ type: 'fc', band: 'X', f: 8.8, prf: 3100, scan: 3, duty: 0.35, pwr: 0.5, det: 85 }],
    threat: { range: 45, maxAltFt: 62000, minAltFt: 300, missiles: 4, pk: 0.5, speed: 1.0 },
    ir: 0.5, eo: 0.45, sar: 0.7,
    esmClass: 'РЛС сопровождения X-диапазона', sarClass: '3–4 гусеничные машины', eoClass: 'самоходные пусковые',
  },
  sam_sr: {
    name: 'ЗРК ближнего действия «Шмель»', short: 'ЗРК БлД', cat: 'ad', value: 2, mobile: true,
    emitters: [{ type: 'fc', band: 'Ku', f: 14.2, prf: 8000, scan: 1.5, duty: 0.3, pwr: 0.3, det: 30 }],
    threat: { range: 12, maxAltFt: 21000, minAltFt: 100, missiles: 8, pk: 0.55, speed: 0.8 },
    ir: 0.4, eo: 0.35, sar: 0.5,
    esmClass: 'РЛС Ku-диапазона малой мощности', sarClass: 'одиночная гусеничная машина', eoClass: 'зенитный комплекс на шасси',
  },
  cp: {
    name: 'Командный пункт ПВО', short: 'КП', cat: 'cp', value: 5,
    emitters: [
      { type: 'comms', band: 'VHF', f: 0.08, prf: 0, scan: 0, duty: 0.4, pwr: 0.6, det: 0 },
      { type: 'datalink', band: 'UHF', f: 0.95, prf: 0, scan: 0, duty: 0.6, pwr: 0.5, det: 0 },
    ],
    ir: 0.6, eo: 0.3, sar: 0.6,
    esmClass: 'УКВ-связь + линия передачи данных', sarClass: 'укрытия, антенное поле', eoClass: 'заглублённые сооружения, антенны',
  },
  sigint: {
    name: 'Пост радиотехнической разведки', short: 'ПРТР', cat: 'ad', value: 4,
    emitters: [{ type: 'comms', band: 'UHF', f: 0.42, prf: 0, scan: 0, duty: 0.08, pwr: 0.3, det: 0 }],
    ir: 0.3, eo: 0.45, sar: 0.55, passive: true,
    esmClass: 'редкие короткие передачи', sarClass: 'антенные мачты, фургоны', eoClass: 'антенное поле пассивного поста',
  },
  gps_jammer: {
    name: 'Станция помех навигации', short: 'ПОМЕХИ', cat: 'ew', value: 2,
    emitters: [{ type: 'jammer', band: 'L', f: 1.575, prf: 0, scan: 0, duty: 1.0, pwr: 0.9, det: 0 }],
    ir: 0.35, eo: 0.25, sar: 0.4,
    esmClass: 'шумовая помеха в L-диапазоне', sarClass: 'фургон и мачта', eoClass: 'фургон с антенной',
  },
  airbase: {
    name: 'Аэродром', short: 'АЭР', cat: 'base', value: 3,
    emitters: [
      { type: 'search', band: 'S', f: 2.8, prf: 1100, scan: 4, duty: 0.9, pwr: 0.7, det: 120 },
      { type: 'comms', band: 'VHF', f: 0.12, prf: 0, scan: 0, duty: 0.5, pwr: 0.7, det: 0 },
    ],
    ir: 0.7, eo: 0.95, sar: 0.95,
    esmClass: 'диспетчерская РЛС + связь', sarClass: 'ВПП, укрытия, стоянки', eoClass: 'аэродром',
  },
  aircraft_group: {
    name: 'Группа самолётов на стоянке', short: 'САМ', cat: 'base', value: 2,
    emitters: [], ir: 0.5, eo: 0.8, sar: 0.8,
    esmClass: '—', sarClass: 'самолёты на стоянке', eoClass: 'истребители на стоянке',
  },
  depot: {
    name: 'Склад боеприпасов', short: 'СКЛАД', cat: 'ground', value: 3,
    emitters: [{ type: 'comms', band: 'VHF', f: 0.06, prf: 0, scan: 0, duty: 0.12, pwr: 0.3, det: 0 }],
    ir: 0.3, eo: 0.7, sar: 0.8,
    esmClass: 'УКВ-связь охраны', sarClass: 'обвалованные хранилища', eoClass: 'складской комплекс',
  },
  convoy: {
    name: 'Колонна техники', short: 'КОЛ', cat: 'ground', value: 2, mobile: true,
    emitters: [{ type: 'comms', band: 'VHF', f: 0.05, prf: 0, scan: 0, duty: 0.25, pwr: 0.4, det: 0 }],
    ir: 0.8, eo: 0.6, sar: 0.75,
    esmClass: 'тактическая связь', sarClass: 'движущиеся цели (GMTI)', eoClass: 'колонна грузовиков и бронетехники',
  },
  artillery: {
    name: 'Позиция реактивной артиллерии', short: 'РСЗО', cat: 'ground', value: 3,
    emitters: [{ type: 'comms', band: 'VHF', f: 0.045, prf: 0, scan: 0, duty: 0.2, pwr: 0.35, det: 0 }],
    ir: 0.55, eo: 0.5, sar: 0.7,
    esmClass: 'тактическая связь', sarClass: '6–12 машин в линию', eoClass: 'пусковые РСЗО',
  },
  secret_complex: {
    name: 'Секретный подземный комплекс', short: 'ОБ-Х', cat: 'secret', value: 8,
    emitters: [
      { type: 'comms', band: 'UHF', f: 0.31, prf: 0, scan: 0, duty: 0.3, pwr: 0.4, det: 0, enc: true },
      { type: 'search', band: 'C', f: 5.6, prf: 1800, scan: 7, duty: 0.4, pwr: 0.5, det: 90 },
    ],
    ir: 0.85, eo: 0.25, sar: 0.45,
    esmClass: 'шифрованная связь + РЛС охраны C', sarClass: 'порталы в склоне, ЛЭП', eoClass: 'вентиляционные шахты, охраняемый периметр',
  },
  factory: {
    name: 'Промышленный объект', short: 'ЗАВОД', cat: 'misc', value: 1,
    emitters: [], ir: 0.75, eo: 0.9, sar: 0.9,
    esmClass: '—', sarClass: 'цеха, трубы', eoClass: 'обычный завод',
  },
  mine: {
    name: 'Горнодобывающее предприятие', short: 'ШАХТА', cat: 'misc', value: 1,
    emitters: [{ type: 'comms', band: 'VHF', f: 0.15, prf: 0, scan: 0, duty: 0.3, pwr: 0.3, det: 0 }],
    ir: 0.5, eo: 0.85, sar: 0.8,
    esmClass: 'гражданская УКВ-связь', sarClass: 'отвалы, копры', eoClass: 'шахта',
  },
  ship_cruiser: {
    name: 'Ракетный крейсер', short: 'КРЛ', cat: 'naval', value: 6,
    emitters: [
      { type: 'search', band: 'S', f: 3.3, prf: 700, scan: 4, duty: 0.9, pwr: 1.0, det: 160 },
      { type: 'fc', band: 'X', f: 9.9, prf: 3800, scan: 0, duty: 0.1, pwr: 0.6, det: 100 },
    ],
    threat: { range: 90, maxAltFt: 75000, minAltFt: 100, missiles: 16, pk: 0.4, speed: 1.2 },
    ir: 0.8, eo: 0.9, sar: 1.0,
    esmClass: 'корабельная РЛС S + подсвет X', sarClass: 'крупная надводная цель ~180 м', eoClass: 'крейсер',
  },
  ship_destroyer: {
    name: 'Эсминец', short: 'ЭМ', cat: 'naval', value: 4,
    emitters: [{ type: 'search', band: 'C', f: 5.2, prf: 1500, scan: 3, duty: 0.85, pwr: 0.8, det: 120 }],
    threat: { range: 40, maxAltFt: 55000, minAltFt: 100, missiles: 12, pk: 0.45, speed: 1.0 },
    ir: 0.7, eo: 0.85, sar: 0.9,
    esmClass: 'корабельная РЛС C-диапазона', sarClass: 'надводная цель ~150 м', eoClass: 'эсминец',
  },
  ship_frigate: {
    name: 'Фрегат', short: 'ФР', cat: 'naval', value: 3,
    emitters: [{ type: 'search', band: 'X', f: 9.1, prf: 2400, scan: 2.5, duty: 0.8, pwr: 0.6, det: 80 }],
    threat: { range: 25, maxAltFt: 40000, minAltFt: 50, missiles: 8, pk: 0.45, speed: 0.9 },
    ir: 0.6, eo: 0.8, sar: 0.8,
    esmClass: 'навигационно-обзорная РЛС X', sarClass: 'надводная цель ~120 м', eoClass: 'фрегат',
  },
  ship_supply: {
    name: 'Судно снабжения', short: 'СС', cat: 'naval', value: 2,
    emitters: [{ type: 'search', band: 'X', f: 9.4, prf: 1000, scan: 2.5, duty: 0.9, pwr: 0.35, det: 40 }],
    ir: 0.6, eo: 0.85, sar: 0.85,
    esmClass: 'навигационная РЛС', sarClass: 'крупное судно ~170 м', eoClass: 'танкер снабжения',
  },
  ship_landing: {
    name: 'Большой десантный корабль', short: 'БДК', cat: 'naval', value: 4,
    emitters: [{ type: 'search', band: 'X', f: 9.3, prf: 1300, scan: 2.5, duty: 0.85, pwr: 0.45, det: 50 }],
    ir: 0.65, eo: 0.85, sar: 0.85,
    esmClass: 'навигационная РЛС + связь', sarClass: 'надводная цель ~110 м', eoClass: 'десантный корабль',
  },
  wreck: {
    name: 'Место падения самолёта', short: 'ОБЛОМКИ', cat: 'sar_target', value: 6,
    emitters: [{ type: 'beacon', band: 'UHF', f: 0.406, prf: 0, scan: 0, duty: 0.08, pwr: 0.25, det: 0 }],
    ir: 0.45, eo: 0.35, sar: 0.5,
    esmClass: 'аварийный радиомаяк 406 МГц', sarClass: 'металлические обломки', eoClass: 'обломки, следы пожара',
  },
  survivors: {
    name: 'Экипаж (выжившие)', short: 'ЭКИПАЖ', cat: 'sar_target', value: 8,
    emitters: [{ type: 'comms', band: 'UHF', f: 0.243, prf: 0, scan: 0, duty: 0.03, pwr: 0.2, det: 0 }],
    ir: 0.25, eo: 0.1, sar: 0.05,
    esmClass: 'короткие выходы на аварийной частоте', sarClass: '—', eoClass: 'люди, сигнальный огонь',
  },
  search_party: {
    name: 'Поисковая группа противника', short: 'ПОИСК', cat: 'ground', value: 2, mobile: true,
    emitters: [{ type: 'comms', band: 'VHF', f: 0.052, prf: 0, scan: 0, duty: 0.35, pwr: 0.45, det: 0 }],
    ir: 0.7, eo: 0.5, sar: 0.6,
    esmClass: 'тактическая связь', sarClass: 'движущаяся техника', eoClass: 'вертолёт и машины',
  },
  decoy_emitter: {
    name: 'Имитатор излучения (ложная цель)', short: 'ЛОЖН', cat: 'decoy', value: 2, decoy: true,
    emitters: [{ type: 'search', band: 'S', f: 3.1, prf: 900, scan: 5, duty: 0.98, pwr: 0.85, det: 0, fake: true }],
    ir: 0.05, eo: 0.15, sar: 0.3,
    esmClass: 'РЛС обзора S (параметры неестественно стабильны)', sarClass: 'одиночный малый объект', eoClass: 'небольшой фургон',
  },
  decoy_visual: {
    name: 'Макет пусковых установок', short: 'МАКЕТ', cat: 'decoy', value: 2, decoy: true,
    emitters: [], ir: 0.03, eo: 0.6, sar: 0.2,
    esmClass: '—', sarClass: 'слабое отражение (не металл)', eoClass: 'похоже на позицию ЗРК',
  },
};

// Что видит РТР по воздушным излучателям
export const AIR_TYPES = {
  fighter: {
    name: 'Истребитель-перехватчик Ф-31', short: 'Ф-31',
    emitter: { type: 'air', band: 'X', f: 9.7, prf: 12000, scan: 2, duty: 0.8, pwr: 0.55, det: 105 },
    esmClass: 'бортовая РЛС истребителя', speed: 0.27, ceilingFt: 62000, zoomFt: 74000, missileRange: 70, irst: 45,
  },
  hunter: {
    name: 'Перехватчик Ф-41 «Охотник»', short: 'Ф-41',
    emitter: { type: 'air', band: 'X', f: 10.1, prf: 15000, scan: 2, duty: 0.6, pwr: 0.45, det: 130, lpi: true },
    esmClass: 'РЛС с малой вероятностью перехвата', speed: 0.31, ceilingFt: 68000, zoomFt: 79000, missileRange: 95, irst: 70,
  },
  awacs: {
    name: 'Самолёт ДРЛО А-70', short: 'А-70',
    emitter: { type: 'air', band: 'S', f: 3.0, prf: 400, scan: 10, duty: 0.95, pwr: 1.0, det: 260 },
    esmClass: 'мощная РЛС обзора с вращающейся антенной', speed: 0.2, ceilingFt: 38000, zoomFt: 38000, missileRange: 0, irst: 0,
  },
  recon: {
    name: 'Самолёт-разведчик Р-12', short: 'Р-12',
    emitter: { type: 'air', band: 'X', f: 9.0, prf: 2000, scan: 4, duty: 0.4, pwr: 0.4, det: 90 },
    esmClass: 'РЛС бокового обзора', speed: 0.22, ceilingFt: 45000, zoomFt: 45000, missileRange: 0, irst: 30,
  },
  transport: {
    name: 'Военно-транспортный самолёт', short: 'ВТС',
    emitter: { type: 'air', band: 'X', f: 9.3, prf: 1200, scan: 3, duty: 0.6, pwr: 0.3, det: 30 },
    esmClass: 'метеонавигационная РЛС', speed: 0.2, ceilingFt: 35000, zoomFt: 35000, missileRange: 0, irst: 0,
  },
  helicopter: {
    name: 'Поисково-спасательный вертолёт', short: 'ВЕРТ',
    emitter: { type: 'air', band: 'VHF', f: 0.12, prf: 0, scan: 0, duty: 0.3, pwr: 0.3, det: 0 },
    esmClass: 'УКВ-связь вертолёта', speed: 0.07, ceilingFt: 12000, zoomFt: 12000, missileRange: 0, irst: 0,
  },
};

export const BAND_ORDER = ['VHF', 'UHF', 'L', 'S', 'C', 'X', 'Ku'];

export function emitterTypeName(type) {
  return {
    search: 'РЛС обзора', fc: 'РЛС наведения', comms: 'радиосвязь', datalink: 'линия данных',
    beacon: 'радиомаяк', jammer: 'постановщик помех', air: 'бортовая РЛС',
  }[type] || type;
}
