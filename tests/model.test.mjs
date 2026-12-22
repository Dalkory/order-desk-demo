import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildOrder, filterItems } from '../web/model.js';

const source = JSON.parse(readFileSync(new URL('../web/order.json', import.meta.url), 'utf8'));
const quoteFields = ['supplierName', 'supplierSku', 'shippingEta', 'unitPriceKopecks', 'lineTotalKopecks'];
const ids = items => items.map(item => item.id);

test('По умолчанию сохраняется исходная частично обработанная заявка', () => {
  const { mode, hasInvoice, ...order } = buildOrder(source);
  assert.equal(mode, 'partial');
  assert.equal(hasInvoice, true);
  assert.deepEqual(order, source);
  assert.equal(order.totalKopecks, 13_178_600);
  assert.deepEqual(ids(filterItems(order.items, 'other')), [10]);
});

test('Получение заявки скрывает весь подбор и счёт', () => {
  const order = buildOrder(source, 'received');
  assert.equal(order.hasInvoice, false);
  assert.equal(order.invoice, null);
  assert.equal(order.paymentStatus, 'unpaid');
  assert.equal(order.totalCount, 10);
  assert.equal(order.processedCount, 0);
  assert.equal(order.totalKopecks, 0);
  for (const [index, item] of order.items.entries()) {
    assert.equal(item.status, 'pending');
    for (const field of quoteFields) assert.equal(item[field], null);
    for (const field of ['id', 'clientName', 'unit', 'quantity']) {
      assert.equal(item[field], source.items[index][field]);
    }
  }
});

for (const mode of ['partial', 'review', 'confirmed', 'paid']) {
  test(`${mode}: в счёте ровно девять позиций, десятая не участвует в расчёте`, () => {
    const order = buildOrder(source, mode);
    assert.equal(order.mode, mode);
    assert.equal(order.processedCount, 9);
    assert.equal(order.totalCount, 10);
    assert.equal(order.hasInvoice, true);
    assert.deepEqual(order.invoice, source.invoice);
    assert.equal(order.paymentStatus, mode === 'paid' ? 'paid' : 'unpaid');
    assert.deepEqual(filterItems(order.items, 'matched'), source.items.slice(0, 9));
    assert.deepEqual(filterItems(order.items, 'other'), [{
      ...source.items[9], status: mode === 'partial' ? 'pending' : 'unavailable',
    }]);
    assert.equal(order.totalKopecks, 13_178_600);
  });
}

test('Сценарии изолированы от исходника и друг от друга', () => {
  const data = structuredClone(source);
  const paid = buildOrder(data, 'paid');
  const partial = buildOrder(data);
  buildOrder(data, 'received');
  paid.payer.name = 'Другой плательщик';
  paid.invoice.number = 'Другой счёт';
  paid.items[0].clientName = 'Другая позиция';
  assert.deepEqual(data, source);
  assert.deepEqual(partial, buildOrder(source));
});

test('Фильтры ищут по двум названиям и артикулу, учитывают разбиение на слова и Ё', () => {
  const { items } = buildOrder(source, 'review');
  assert.deepEqual(ids(filterItems(items, 'all', '  ДУ110  \t SINIKON ')), [1]);
  assert.deepEqual(ids(filterItems(items, 'matched', ' dEmO-008 ')), [8]);
  assert.deepEqual(ids(filterItems(items, 'other', 'ТРОЙНИК')), [10]);
  assert.deepEqual(ids(filterItems(items, 'matched', 'ТРОЙНИК')), [5]);
  assert.deepEqual(ids(filterItems(items, 'all', '   ')), ids(items));
  assert.deepEqual(filterItems(items, 'other', 'null'), []);
  items[0].supplierName = 'Чёрный  шланг';
  assert.deepEqual(ids(filterItems(items, 'all', 'черный шланг')), [1]);
});

test('Копейки не округляются до рублей', () => {
  const data = structuredClone(source);
  const item = data.items[0];
  item.unitPriceKopecks += 1;
  item.lineTotalKopecks += item.quantity;
  data.totalKopecks += item.quantity;
  assert.equal(buildOrder(data, 'confirmed').totalKopecks, 13_178_608);
});

test('Ошибки данных выявляются до показа любого сценария', () => {
  const invalid = [
    o => { o.currency = 'USD'; },
    o => { o.paymentStatus = 'paid'; },
    o => { o.invoice = null; },
    o => { o.payer = null; },
    o => { o.totalCount--; },
    o => { o.processedCount--; },
    o => { o.totalKopecks++; },
    o => { o.items[1].id = 1; },
    o => { o.items[1].quantity = 0; },
    o => { o.items[1].clientName = '  '; },
    o => { o.items[1].supplierSku = null; },
    o => { o.items[1].unitPriceKopecks = 0.1; },
    o => { o.items[1].lineTotalKopecks++; },
    o => { o.items[1].status = 'lost'; },
    o => { o.items[9].unitPriceKopecks = 0; },
    o => { o.items[9].supplierName = 'Противоречие'; },
    o => {
      o.items[1].unitPriceKopecks = Number.MAX_SAFE_INTEGER;
      o.items[1].lineTotalKopecks = Number.MAX_SAFE_INTEGER * o.items[1].quantity;
    },
  ];
  for (const mutate of invalid) {
    const data = structuredClone(source);
    mutate(data);
    assert.throws(() => buildOrder(data, 'received'), TypeError, mutate.toString());
  }
  assert.throws(() => buildOrder(null), TypeError);
  assert.throws(() => buildOrder(source, 'bad-mode'), TypeError);
  assert.throws(() => filterItems(source.items, 'bad-filter'), TypeError);
});
