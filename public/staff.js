// Rushly staff tools, shared by the kitchen screen (kitchen.html), the staff POS (pos.html)
// and the ticket preview (tickets.html): printed tickets and the "send back" reason picker.
(function () {
  const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const money = n => '$' + Number(n || 0).toFixed(2);
  const TYPES = { delivery:'DELIVERY', pickup:'PICKUP', eatIn:'DINE IN' };
  const qty = i => i.quantity ?? i.qty ?? 1;

  function when(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' }) + '  '
      + d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
  }

  // How the money stands, in a few words for the bottom of a ticket
  function payWords(o) {
    const p = o.payment || {};
    if (p.status === 'refunded') return 'REFUNDED';
    if (p.status === 'paid') return p.method === 'online' ? 'PAID ONLINE' : `PAID ${String(p.paidWith || '').toUpperCase()}`.trim();
    if (o.status === 'cancelled') return 'CANCELLED';
    return o.orderType === 'delivery' ? `COLLECT ${money(o.total)} ON DELIVERY` : `DUE ${money(o.total)}`;
  }

  // One 80 mm ticket (the common receipt-printer width). Big order number and type so it reads from a distance.
  function ticket(o) {
    const c = o.customer || {};
    const items = (o.items || []).map(i => `<div class="tk-item">
        <div class="tk-line"><b class="tk-qty">${qty(i)}</b><b>${esc(i.name)}</b></div>
        ${(i.options || []).map(x => `<div class="tk-opt">${esc(x)}</div>`).join('')}
      </div>`).join('');
    const count = (o.items || []).reduce((n, i) => n + qty(i), 0);
    return `<article class="tk">
      <div class="tk-rest">${esc(o.restaurantName || '')}</div>
      ${o.sentBack && o.status !== 'cancelled' ? `<div class="tk-alert">SENT BACK: ${esc(o.sentBack.reason)}</div>` : ''}
      ${o.status === 'cancelled' ? '<div class="tk-alert">CANCELLED - DO NOT MAKE</div>' : ''}
      <div class="tk-head"><span class="tk-type">${TYPES[o.orderType] || esc(o.orderType)}</span><span class="tk-num">#${o.id}</span></div>
      <div class="tk-small">${when(o.createdAt)}${o.source === 'pos' ? ' · counter' : ' · online'}</div>
      <hr>
      ${c.tableNumber ? `<div class="tk-big">TABLE ${esc(c.tableNumber)}</div>` : ''}
      <div class="tk-cust"><b>${esc(c.name || 'Walk-in')}</b>${c.phone ? `  ${esc(c.phone)}` : ''}</div>
      ${c.address ? `<div class="tk-cust">${esc(c.address)}</div>` : ''}
      <hr>
      ${items}
      ${c.notes ? `<hr><div class="tk-note">NOTE: ${esc(c.notes)}</div>` : ''}
      <hr>
      <div class="tk-line tk-total"><span>${count} item${count === 1 ? '' : 's'}</span><span>TOTAL ${money(o.total)}</span></div>
      <div class="tk-pay">${payWords(o)}</div>
    </article>`;
  }

  const TICKET_CSS = `
    .tk { width:72mm; padding:4mm 3mm 6mm; background:#fff; color:#000; font:14px/1.3 "Courier New",Courier,monospace; }
    .tk hr { border:0; border-top:2px dashed #000; margin:6px 0; }
    .tk-rest { text-align:center; font-weight:700; font-size:15px; text-transform:uppercase; }
    .tk-head { display:flex; justify-content:space-between; align-items:baseline; margin-top:4px; }
    .tk-type { font-size:20px; font-weight:900; }
    .tk-num { font-size:30px; font-weight:900; }
    .tk-big { font-size:22px; font-weight:900; text-align:center; }
    .tk-small { font-size:12px; }
    .tk-cust { font-size:14px; }
    .tk-item { margin:5px 0; }
    .tk-line { display:flex; gap:8px; font-size:16px; }
    .tk-qty { min-width:26px; }
    .tk-opt { padding-left:34px; font-size:14px; }
    .tk-opt::before { content:"- "; }
    .tk-note { font-weight:700; font-size:15px; }
    .tk-alert { text-align:center; font-weight:900; font-size:15px; border:2px solid #000; padding:3px; margin:6px 0; }
    .tk-total { justify-content:space-between; font-weight:700; }
    .tk-pay { text-align:center; font-weight:900; font-size:16px; margin-top:6px; }
    #tk-print { display:none; }
    @media print {
      @page { size:80mm auto; margin:0; }
      body > *:not(#tk-print) { display:none !important; }
      body { background:#fff !important; margin:0; }
      #tk-print { display:block !important; }
      #tk-print .tk { break-after:page; page-break-after:always; }
      #tk-print .tk:last-child { break-after:auto; page-break-after:auto; }
    }`;
  const style = document.createElement('style');
  style.textContent = TICKET_CSS;
  document.head.appendChild(style);

  // Print one or more tickets through the browser's print dialog
  function print(orders) {
    const list = [].concat(orders).filter(Boolean);
    if (!list.length) return;
    let area = document.getElementById('tk-print');
    if (!area) { area = document.createElement('div'); area.id = 'tk-print'; document.body.appendChild(area); }
    area.innerHTML = list.map(ticket).join('');
    window.print();
  }

  // Ask why an order is going back to the kitchen. Resolves to the reason, or null if cancelled.
  const REASONS = ['Remake', 'Wrong item', 'Missing item', 'Cold', 'Customer changed order'];
  function askReason(order) {
    return new Promise(resolve => {
      const bg = document.createElement('div');
      bg.className = 'sb-bg';
      bg.innerHTML = `<form class="sb" role="dialog" aria-modal="true" aria-labelledby="sb-title">
        <h2 id="sb-title">Send order #${order.id} back to the kitchen</h2>
        <p>It goes back to <b>Preparing</b> with a red "Sent back" label, and its items are un-checked.</p>
        <div class="sb-reasons">${REASONS.map(r => `<button type="button" data-reason="${esc(r)}">${esc(r)}</button>`).join('')}</div>
        <label>Or type a reason<input name="other" maxlength="120" placeholder="e.g. no onions on the burger"></label>
        <div class="sb-actions"><button type="button" class="sb-cancel">Never mind</button><button type="submit" class="sb-go">Send back</button></div>
      </form>`;
      const done = value => { bg.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
      const onKey = e => { if (e.key === 'Escape') done(null); };
      document.addEventListener('keydown', onKey);
      bg.addEventListener('click', e => {
        if (e.target === bg || e.target.closest('.sb-cancel')) return done(null);
        const b = e.target.closest('[data-reason]');
        if (b) done(b.dataset.reason);
      });
      bg.querySelector('form').addEventListener('submit', e => {
        e.preventDefault();
        done(bg.querySelector('input').value.trim() || 'Sent back');
      });
      document.body.appendChild(bg);
      bg.querySelector('[data-reason]').focus();
    });
  }
  const DIALOG_CSS = `
    .sb-bg { position:fixed; inset:0; z-index:50; background:#000a; display:grid; place-items:center; padding:16px; }
    .sb { width:min(480px,100%); background:#fff; color:#1a1a1f; border-radius:16px; padding:22px; font-family:-apple-system,Arial,sans-serif; }
    .sb h2 { margin:0 0 6px; font-size:20px; }
    .sb p { margin:0 0 14px; color:#555; font-size:14px; }
    .sb-reasons { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    .sb button { font:inherit; cursor:pointer; }
    .sb-reasons button { border:1.5px solid #e8e8ec; background:#fff; border-radius:10px; padding:12px; font-weight:700; text-align:left; }
    .sb-reasons button:hover, .sb-reasons button:focus-visible { border-color:#ff3d00; color:#b32d00; outline:none; }
    .sb label { display:block; margin-top:14px; font-size:14px; font-weight:700; }
    .sb input { display:block; width:100%; margin-top:6px; font:inherit; padding:10px 12px; border:1.5px solid #e8e8ec; border-radius:10px; box-sizing:border-box; }
    .sb-actions { display:flex; justify-content:flex-end; gap:10px; margin-top:16px; }
    .sb-cancel { background:none; border:0; color:#666; text-decoration:underline; }
    .sb-go { border:0; border-radius:10px; background:#ff3d00; color:#fff; padding:11px 18px; font-weight:700; }`;
  style.textContent += DIALOG_CSS;

  window.RushlyStaff = { esc, money, ticket, print, askReason, payWords };
})();
