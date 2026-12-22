const modes = new Set(['received', 'partial', 'review', 'confirmed', 'paid']);
const filters = new Set(['all', 'matched', 'other']);
const offerFields = ['supplierName', 'supplierSku', 'shippingEta', 'unitPriceKopecks', 'lineTotalKopecks'];

function requireValue(condition, message) {
  if (!condition) throw new TypeError(message);
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

// Check the source before applying a preview, even if the preview hides prices.
function validateSource(source) {
  requireValue(hasText(source?.number) && source.currency === 'RUB', 'Проверьте номер и валюту заявки.');
  requireValue(source.paymentStatus === 'unpaid', 'Исходная заявка должна быть неоплаченной.');
  requireValue(hasText(source.payer?.name), 'Не указан плательщик.');
  requireValue(hasText(source.invoice?.number) && hasText(source.invoice.url) &&
    hasText(source.invoice.filename), 'Не хватает данных счёта.');
  requireValue(Array.isArray(source.items) && source.items.length > 0 &&
    source.totalCount === source.items.length, 'Проверьте общее число позиций.');

  const ids = new Set();
  let processedCount = 0;
  let totalKopecks = 0;
  for (const item of source.items) {
    requireValue(positiveInteger(item?.id) && !ids.has(item.id), 'Номер позиции отсутствует или повторяется.');
    ids.add(item.id);
    const label = `Позиция ${item.id}`;
    requireValue(hasText(item.clientName) && hasText(item.unit) && positiveInteger(item.quantity),
      `${label}: проверьте название, единицу измерения и количество.`);
    if (item.status === 'pending') {
      requireValue(offerFields.every(field => item[field] === null),
        `${label}: в ожидании подбора не должно быть предложения поставщика.`);
      continue;
    }
    requireValue(item.status === 'matched', `${label}: неизвестный исходный статус.`);
    requireValue(hasText(item.supplierName) && hasText(item.supplierSku) && hasText(item.shippingEta),
      `${label}: не хватает данных поставщика.`);
    requireValue(positiveInteger(item.unitPriceKopecks), `${label}: некорректная цена в копейках.`);
    const lineTotal = item.quantity * item.unitPriceKopecks;
    requireValue(Number.isSafeInteger(lineTotal) && lineTotal === item.lineTotalKopecks,
      `${label}: сумма не соответствует цене и количеству.`);
    totalKopecks += lineTotal;
    requireValue(Number.isSafeInteger(totalKopecks), 'Сумма заявки выходит за пределы точного расчёта.');
    processedCount++;
  }
  requireValue(processedCount === source.processedCount, 'Не сходится число подобранных позиций.');
  requireValue(totalKopecks === source.totalKopecks, 'Итог заявки не совпадает с суммой позиций.');
  return { processedCount, totalKopecks };
}

/** Build a preview from the original, partially priced order. */
export function buildOrder(source, mode = 'partial') {
  requireValue(modes.has(mode), 'Неизвестный режим заявки.');
  const totals = validateSource(source);
  const order = structuredClone(source);
  order.mode = mode;
  order.hasInvoice = mode !== 'received';
  order.paymentStatus = mode === 'paid' ? 'paid' : 'unpaid';
  order.processedCount = order.hasInvoice ? totals.processedCount : 0;
  order.totalKopecks = order.hasInvoice ? totals.totalKopecks : 0;
  if (mode === 'received') {
    order.invoice = null;
    order.processingNote = 'Заявка получена. Подбираем позиции и уточняем цены.';
    for (const item of order.items) {
      item.status = 'pending';
      for (const field of offerFields) item[field] = null;
    }
  } else if (mode !== 'partial') {
    for (const item of order.items) {
      if (item.status === 'pending') item.status = 'unavailable';
    }
    order.processingNote = {
      review: 'Не всё удалось подобрать. Согласуйте заказ по найденным позициям.',
      confirmed: 'Состав заказа согласован. Ожидаем оплату счёта.',
      paid: 'Счёт оплачен. В заказ вошли только согласованные позиции.',
    }[mode];
  }
  return order;
}

function normalize(text) {
  return text.normalize('NFC').toLowerCase().replaceAll('ё', 'е').trim().replace(/\s+/gu, ' ');
}

/** A query can span the buyer's wording, the supplier's name and the SKU. */
export function filterItems(items, filter = 'all', query = '') {
  requireValue(Array.isArray(items) && filters.has(filter) && typeof query === 'string',
    'Проверьте список позиций, фильтр и строку поиска.');
  const words = normalize(query).split(' ').filter(Boolean);
  return items.filter(item => {
    if (filter === 'matched' && item.status !== 'matched') return false;
    if (filter === 'other' && item.status !== 'pending' && item.status !== 'unavailable') return false;
    const text = normalize([item.clientName, item.supplierName, item.supplierSku].join(' '));
    return words.every(word => text.includes(word));
  });
}
