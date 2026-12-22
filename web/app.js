import {buildOrder,filterItems} from './model.js';

const $ = id => document.getElementById(id);
const buttons = [...document.querySelectorAll('[data-filter]')];
const money = new Intl.NumberFormat('ru-RU', {style:'currency',currency:'RUB',minimumFractionDigits:0});
const rub = kopecks => money.format(kopecks / 100);
const icon = name => '<svg aria-hidden="true"><use href="#'+name+'"/></svg>';
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
let source, order, filter = 'all', toastTimer;

// This selector simulates events from the trading company's system, not a way to pay.
const modes = {
  received: [0,'Заявка получена','Проверяем количество и характеристики товаров. Дальше подберём предложения поставщиков. От вас пока ничего не требуется.','Пока нет цен','Счёт появится после подбора товаров.'],
  partial: [1,'Подобрано 9 из 10 позиций','Уточняем наличие тройника DN160/110. Остальные товары уже можно проверить. Пока ничего подтверждать не нужно.','По 9 позициям','Тройник DN160/110 пока без цены. После подбора сумма может измениться.'],
  review: [2,'Проверьте 9 позиций','Поставщики не нашли тройник DN160/110. Сверьте замены и сроки отгрузки. Если всё подходит, согласуйте заказ без тройника.','К согласованию','Тройник не входит в счёт. Подтверждение состава не списывает деньги.'],
  confirmed: [3,'Состав согласован','Вы согласовали 9 позиций без тройника DN160/110. Передайте счёт в бухгалтерию. Отгрузка начнётся после оплаты.','К оплате за 9 позиций','Можно скачать документ. В демо настоящая оплата недоступна.'],
  paid: [4,'Готовим к отгрузке','Оплата получена. Подготовим две партии по срокам поставщиков. Дополнительных действий от вас не требуется.','Оплачено за 9 позиций','Отгрузка по позициям через 2–3 и 5–7 рабочих дней после оплаты.']
};
function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(()=>{$('toast').hidden = true;},3500);
}
function showDialog(title,content) {
  $('dialogTitle').textContent = title;
  $('contents').innerHTML = content;
  $('dialog').showModal();
}
function showPayer() {
  const d = order.payer;
  const list = [['Плательщик',d.name],['ИНН',d.inn],['КПП',d.kpp],['Адрес',d.address],['Электронная почта',d.email]];
  showDialog('Реквизиты плательщика','<dl>'+list.map(([name,value])=>'<dt>'+name+'</dt><dd>'+esc(value)+'</dd>').join('')+'</dl><p class="small">'+esc(d.note)+'</p>');
}
function showApproval() {
  const missing = order.items.find(i=>i.status==='unavailable');
  showDialog('Согласовать заказ?', '<p>В заказ войдут '+order.processedCount+' позиций на <strong>'+rub(order.totalKopecks)+'</strong>. '+esc(missing.clientName)+' в количестве '+missing.quantity+' шт. будет исключён.</p><p class="small">Учебный режим. Данные не отправляются, деньги не списываются.</p><button class="btn" id="confirm">Согласовать без DN160/110</button>');
  $('confirm').onclick = () => {
    $('dialog').close();
    changeMode('confirmed');
    $('bill').focus({preventScroll:true});
    notify('Состав согласован в демо');
  };
}

function changeMode(mode) {
  order = buildOrder(source,mode);
  const [index,heading,guide,label,note] = modes[mode];
  const paid = order.paymentStatus === 'paid';
  $('demo').value = mode;
  $('stage').textContent = heading;
  $('guide').textContent = guide;
  $('priceLabel').textContent = label;
  $('total').textContent = order.hasInvoice ? rub(order.totalKopecks) : 'Сумма уточняется';
  $('note').textContent = note;
  $('payment').className = order.hasInvoice ? order.paymentStatus : '';
  $('payment').textContent = !order.hasInvoice ? 'Счёт не выставлен' : paid ? 'Оплачено' : 'Не оплачено';
  $('approve').hidden = mode !== 'review';
  $('bill').hidden = !order.hasInvoice;
  if (order.hasInvoice) {
    $('bill').href = '.'+order.invoice.url;
    $('bill').download = order.invoice.filename;
    $('bill').title = 'Учебный счёт № '+order.invoice.number+' на 9 позиций';
  } else $('bill').removeAttribute('href');
  $('steps').innerHTML = ['Получена','Подбор','Проверка','Согласовано'].map((name,i)=>{
    const state = i<index ? 'done' : i===index ? 'now' : 'future';
    const marker = i<index ? icon('check') : i+1;
    return '<li class="'+state+'"'+(i===index?' aria-current="step"':'')+'><b>'+marker+'</b>'+(i<index?'<span class="visually">Завершено. </span>':'')+name+'</li>';
  }).join('');
  const text = order.items.some(row=>row.status==='unavailable') ? 'Без замены' : 'В подборе';
  buttons[2].firstChild.nodeValue = text+' ';
  for(const btn of buttons) btn.querySelector('span').textContent = filterItems(order.items,btn.dataset.filter,'').length;
  resetList();
}

function itemRow(item) {
  const matched = item.status==='matched', waiting = item.status==='pending';
  const fallback = waiting ? 'Ищем предложение поставщика' : 'Не удалось подобрать. В счёт не входит';
  const blank = '<span class="unset" aria-label="Нет цены">—</span>';
  const supplier = matched ? esc(item.supplierName)+' <span class="sku">· '+esc(item.supplierSku)+'</span>' : fallback;
  const eta = matched ? '<span class="eta">'+esc(item.shippingEta.replace(' после оплаты','').replace('-','–'))+'</span> <span class="small">после оплаты</span>' :
    '<span class="chip '+item.status+'">'+(waiting?icon('clock')+'В подборе':'Без замены')+'</span>';
  return `<tr>
    <th scope="row"><div class="item"><svg aria-hidden="true" class="part" viewBox="0 0 64 64"><use href="parts.svg#part-${item.id}"/></svg>
      <div><div class="original"><span class="visually">Ваша заявка. </span>${esc(item.clientName)}</div>
      <div class="alt ${waiting?'wait':''}">${icon('reply')}<span>${matched ? '<span class="from">От поставщика · </span>' : ''}${supplier}</span></div></div></div></th>
    <td data-title="Кол-во">${item.quantity} ${esc(item.unit)}</td>
    <td data-title="Цена за ед.">${matched ? rub(item.unitPriceKopecks):blank}</td>
    <td class="sum" data-title="Сумма">${matched ? rub(item.lineTotalKopecks):blank}</td>
    <td>${eta}</td></tr>`;
}

function showRows() {
  const rows = filterItems(order.items,filter,$('query').value);
  for(const btn of buttons) btn.setAttribute('aria-pressed',String(btn.dataset.filter===filter));
  $('lines').innerHTML = rows.map(itemRow).join('');
  $('empty').hidden = rows.length > 0;
  $('count').textContent = 'Показано '+rows.length+' из '+order.totalCount;
  $('subtotal').textContent = order.hasInvoice ? 'Итого по всей заявке · 9 из 10' : 'Ожидаем цены поставщиков';
  $('amount').textContent = order.hasInvoice ? rub(order.totalKopecks) : '—';
}
function resetList(){
  filter='all';
  $('query').value='';
  showRows();
}

async function start(){
  const response = await fetch('./order.json');
  if(!response.ok) throw new Error('Данные недоступны');
  source = await response.json();
  // The supplied PDF is static. Fail closed if its fixture is replaced.
  if (source.invoice.url !== '/materials/invoice-demo.pdf' || source.invoice.number !== 'DEMO-853933' ||
      source.totalKopecks !== 13178600 || source.number !== '853933' || source.processedCount !== 9 ||
      source.totalCount !== 10 || source.items[9]?.status !== 'pending') throw new Error('Счёт требует обновления');
  changeMode('partial');
  $('buyer').textContent = order.payer.name;
  $('number').textContent = 'Заявка № '+order.number;
  document.title = $('number').textContent+' · Снаблиния';
  $('payer').onclick = $('info').onclick = showPayer;
  $('close').onclick = ()=>$('dialog').close();
  $('approve').onclick = showApproval;
  $('copyNumber').onclick = async()=>{
    try { await navigator.clipboard.writeText(order.number);notify('Номер заявки скопирован'); }
    catch { showDialog('Номер заявки','<p>'+esc(order.number)+'</p><p class="small">Выделите номер и скопируйте вручную.</p>'); }
  };
  $('query').oninput = showRows;
  $('reset').onclick = ()=>{resetList();buttons[0].focus();};
  for(const btn of buttons) btn.onclick = ()=>{filter=btn.dataset.filter;showRows();};
  $('demo').onchange = e=>changeMode(e.target.value);
  for(const id of ['copyNumber','demo','payer','info']) $(id).disabled=false;
  $('loading').hidden=true;
  $('desk').hidden=false;
}
start().catch(()=>{
  $('loading').innerHTML = 'Не удалось проверить данные заявки. <button class="link">Загрузить ещё раз</button>';
  $('loading').querySelector('button').onclick=()=>location.reload();
});
