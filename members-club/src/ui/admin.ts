// LACED MEMBERS CLUB — admin control panel. Signs in with Supabase Auth accounts; every API call is
// re-authorised server-side by role (owner / manager / viewer).

export function adminHtml(cfg: { supabaseUrl: string; publishableKey: string }): string {
  const conf = JSON.stringify(cfg).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LACED Members Club · Admin</title><meta name="robots" content="noindex">
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--ink:#0b0b0b;--ivory:#f5f1e8;--paper:#fbf9f4;--gold:#bfa46a;--mute:#6f6a60;--line:#e4ddcd;--bad:#8a2a1f;--ok:#2f5d3a}
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;background:var(--paper);color:var(--ink);font-size:14px}
header{background:var(--ink);color:var(--ivory);padding:16px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.brand{font-family:"Cormorant Garamond",serif;letter-spacing:.3em;font-size:18px}.brand b{color:var(--gold);font-weight:500}
nav{display:flex;gap:4px;flex-wrap:wrap}nav button{background:none;border:0;color:#bdb6a6;padding:8px 12px;border-radius:999px;cursor:pointer;font:500 12px Inter;letter-spacing:.12em;text-transform:uppercase}
nav button.on{background:#1d1b17;color:var(--ivory)}
main{max-width:1100px;margin:0 auto;padding:24px 16px 80px}h1,h2{font-family:"Cormorant Garamond",serif;font-weight:500}h1{font-size:34px;margin:0 0 18px}h2{font-size:24px;margin:28px 0 12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px}
.tile{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px}.tile p{margin:0}.k{font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--mute);font-weight:600}.v{font-size:24px;margin-top:6px!important;font-weight:500}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--mute);background:#f7f3ea}
tr.click{cursor:pointer}tr.click:hover{background:#faf6ec}.num{text-align:right;font-variant-numeric:tabular-nums}
input,select,textarea{font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:#fff;width:100%}
.row{display:flex;gap:10px;align-items:end;flex-wrap:wrap}.row>*{flex:1;min-width:140px}
button.b{background:var(--ink);color:var(--ivory);border:0;border-radius:999px;padding:11px 18px;font:600 11px Inter;letter-spacing:.16em;text-transform:uppercase;cursor:pointer;flex:0 0 auto}
button.g{background:transparent;color:var(--ink);border:1px solid var(--ink)}button:disabled{opacity:.5}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px;margin:12px 0}
.pill{display:inline-block;padding:2px 9px;border-radius:999px;border:1px solid var(--line);font-size:11px;letter-spacing:.08em;text-transform:uppercase}
.warn{color:var(--bad)}.okc{color:var(--ok)}.muted{color:var(--mute)}.msg{padding:10px 14px;border-radius:10px;margin:10px 0}.msg.e{background:#f6e3df;color:var(--bad)}.msg.s{background:#e5efe6;color:var(--ok)}
#login{max-width:360px;margin:12vh auto;padding:0 16px}#login h1{text-align:center}
.scroll{overflow-x:auto}
</style></head><body>
<div id="login" hidden><h1>Members Club</h1><p class="muted" style="text-align:center">Sign in with your LACED admin account.</p>
<form id="lf"><p><input id="le" type="email" placeholder="Email" required autocomplete="username"></p><p><input id="lp" type="password" placeholder="Password" required autocomplete="current-password"></p><div id="lmsg"></div><button class="b" style="width:100%">Sign in</button></form></div>
<div id="shell" hidden><header><span class="brand">LACED <b>MEMBERS CLUB</b></span><nav id="nav"></nav><span><span id="who" class="muted"></span> <button class="b g" style="color:#ddd;border-color:#555" id="out">Sign out</button></span></header><main id="main"></main></div>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js"></script>
<script>
(function(){
var CFG=${conf};var sb=supabase.createClient(CFG.supabaseUrl,CFG.publishableKey);var me=null;
function h(t,a){var e=document.createElement(t);a=a||{};for(var k in a){if(k==='on')for(var ev in a.on)e.addEventListener(ev,a.on[ev]);else if(k==='text')e.textContent=a[k];else if(k==='cls')e.className=a[k];else e.setAttribute(k,a[k])}
  for(var i=2;i<arguments.length;i++){var c=arguments[i];if(c==null||c===false)continue;if(Array.isArray(c))c.forEach(function(x){if(x)e.appendChild(typeof x==='string'?document.createTextNode(x):x)});else e.appendChild(typeof c==='string'?document.createTextNode(c):c)}return e}
function egp(m){m=Number(m)||0;var a=Math.abs(m),c=a%100;return (m<0?'-':'')+'EGP '+Math.floor(a/100).toLocaleString('en-US')+(c?'.'+String(c).padStart(2,'0'):'')}
function pct(b){return (Number(b)/100)+'%'}function dt(s){return s?new Date(s).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'}):''}
function toMinor(v){v=String(v).trim();var m=/^(-)?(\\d+)(?:\\.(\\d{1,2}))?$/.exec(v);if(!m)return null;var n=Number(m[2])*100+Number((m[3]||'').padEnd(2,'0'));return m[1]?-n:n}
async function api(path,opt){opt=opt||{};var s=(await sb.auth.getSession()).data.session;if(!s){showLogin();throw new Error('signed out')}
  var r=await fetch('/admin/api'+path,{method:opt.method||'GET',headers:{Authorization:'Bearer '+s.access_token,'Content-Type':'application/json'},body:opt.body?JSON.stringify(opt.body):undefined});
  var j=await r.json().catch(function(){return{}});if(!r.ok)throw new Error(j.error||('Error '+r.status));return j}
var main=document.getElementById('main');function clear(){main.textContent=''}
function msg(text,ok){return h('div',{cls:'msg '+(ok?'s':'e'),text:text})}
function can(role){var R={viewer:1,manager:2,owner:3};return R[me.role]>=R[role]}
var TABS=[['overview','Overview'],['notify','Notify on WhatsApp'],['members','Members'],['orders','Order lookup'],['past','Past orders'],['wa','WhatsApp'],['settings','Programme settings']];
function nav(active){var n=document.getElementById('nav');n.textContent='';TABS.forEach(function(t){n.appendChild(h('button',{cls:t[0]===active?'on':'',text:t[1],on:{click:function(){go(t[0])}}}))})}
function go(tab,arg){location.hash=tab+(arg?'/'+arg:'');}
window.addEventListener('hashchange',route);
function route(){var p=location.hash.slice(1).split('/');var tab=p[0]||'overview';nav(tab);clear();
  var f={notify:notify,overview:overview,members:members,member:member,orders:orders,past:past,wa:wa,settings:settings}[tab]||overview;f(p[1]).catch(function(e){main.appendChild(msg(e.message))})}

async function overview(){var d=await api('/overview');main.appendChild(h('h1',{text:'Overview'}));
  var t=function(k,v,c){return h('div',{cls:'tile'},h('p',{cls:'k',text:k}),h('p',{cls:'v '+(c||''),text:String(v)}))};
  var by=d.by_tier||{};main.appendChild(h('div',{cls:'grid'},t('Total members',d.members),t('Silver',by.silver||0),t('Gold',by.gold||0),t('Platinum',by.platinum||0),t('Black',by.black||0)));
  main.appendChild(h('h2',{text:'LACED Cash'}));
  main.appendChild(h('div',{cls:'grid'},t('Cashback issued',egp(d.issued_minor)),t('Reversed',egp(d.reversed_minor)),t('Redeemed',egp(d.redeemed_minor)),t('Outstanding liability',egp(d.outstanding_minor)),t('Reserved in codes',egp(d.reserved_minor)),t('Pending cashback',egp(d.pending_minor))));
  main.appendChild(h('h2',{text:'Needs attention'}));
  main.appendChild(h('div',{cls:'grid'},t('Tier reviews',d.tier_reviews,d.tier_reviews?'warn':''),t('Failed events',d.failed_events,d.failed_events?'warn':'')));
  main.appendChild(h('h2',{text:'Monthly loyalty cost'}));
  main.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['Month','Earned','Reversed','Redeemed','Adjustments','Net cost'].map(function(x){return h('th',{text:x})})),
    (d.monthly||[]).map(function(m){var net=(m.earned_minor||0)-(m.reversed_minor||0)+(m.adjustments_minor||0);return h('tr',{},h('td',{text:m.month}),h('td',{cls:'num',text:egp(m.earned_minor)}),h('td',{cls:'num',text:egp(m.reversed_minor)}),h('td',{cls:'num',text:egp(m.redeemed_minor)}),h('td',{cls:'num',text:egp(m.adjustments_minor)}),h('td',{cls:'num',text:egp(net)}))}))));
  var rec=await api('/reconcile');main.appendChild(h('p',{cls:rec.length?'warn':'muted',text:rec.length?('Ledger mismatch on '+rec.length+' account(s) — contact your developer.'):'Ledger check: all balances match the ledger.'}))}

async function notify(){main.appendChild(h('h1',{text:'Notify on WhatsApp'}));
  main.appendChild(h('p',{cls:'muted',text:'Customers who earned LACED Cash in the last 14 days. One tap opens WhatsApp with a ready message and their personal wallet link (no sign-in needed).'}));
  if(!can('manager')){main.appendChild(msg('Only managers can send links.'));return}
  var rows=await api('/recent-credits?days=14');if(!rows.length){main.appendChild(h('p',{text:'No new cashback yet. It appears here as soon as an order is delivered and paid.'}));return}
  main.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['Customer','Order','Earned','Balance',''].map(function(x){return h('th',{text:x})})),
    rows.map(function(r){var sent=h('span',{cls:'muted'});return h('tr',{},h('td',{},h('b',{text:[r.first_name,r.last_name].filter(Boolean).join(' ')||'—'}),h('br'),h('span',{cls:'muted',text:r.phone||r.email||''})),
      h('td',{text:r.order_name||''}),h('td',{cls:'num okc',text:egp(r.cashback_credited_minor)}),h('td',{cls:'num',text:egp(r.ledger_balance_minor)}),
      h('td',{},r.whatsapp_url?h('a',{cls:'b',href:r.whatsapp_url,target:'_blank',rel:'noopener',style:'display:inline-block;text-decoration:none',text:'WhatsApp',on:{click:function(){sent.textContent=' opened'}}}):
        h('button',{cls:'b g',text:'Copy message',on:{click:function(){navigator.clipboard.writeText(r.message);sent.textContent=' copied'}}}),sent))}))))}

async function members(q){main.appendChild(h('h1',{text:'Members'}));var inp=h('input',{placeholder:'Search name, phone or email',value:q?decodeURIComponent(q):''});var out=h('div');
  main.appendChild(h('form',{cls:'row',on:{submit:function(e){e.preventDefault();go('members',encodeURIComponent(inp.value))}}},inp,h('button',{cls:'b',text:'Search'})));main.appendChild(out);
  if(!q)return;var rows=await api('/customers?q='+q);if(!rows.length){out.appendChild(h('p',{cls:'muted',text:'No members found.'}));return}
  out.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['Name','Email','Phone','Tier','Balance','Lifetime'].map(function(x){return h('th',{text:x})})),
    rows.map(function(r){return h('tr',{cls:'click',on:{click:function(){go('member',r.id)}}},h('td',{text:[r.first_name,r.last_name].filter(Boolean).join(' ')||'—'}),h('td',{text:r.email||''}),h('td',{text:r.phone||''}),
      h('td',{},h('span',{cls:'pill',text:r.tier_code}),r.tier_review_required?h('span',{cls:'warn',text:' review'}):null),h('td',{cls:'num',text:egp(r.ledger_balance_minor)}),h('td',{cls:'num',text:egp(r.lifetime_spend_minor)}))}))))}

async function member(id){var d=await api('/customers/'+id);var a=d.account,w=d.wallet;if(!a){main.appendChild(msg('Member not found'));return}
  main.appendChild(h('h1',{text:([a.first_name,a.last_name].filter(Boolean).join(' ')||'Member')}));
  main.appendChild(h('p',{cls:'muted',text:[a.email,a.phone,'Shopify #'+a.shopify_customer_id,a.status==='suspended'?'SUSPENDED':''].filter(Boolean).join(' · ')}));
  if(a.tier_review_required)main.appendChild(msg('Tier review: a refund took lifetime spending below the '+a.tier_code+' threshold. Decide whether to keep or change the tier.'));
  var t=function(k,v){return h('div',{cls:'tile'},h('p',{cls:'k',text:k}),h('p',{cls:'v',text:v}))};
  main.appendChild(h('div',{cls:'grid'},t('Tier',w.tier.name+' · '+pct(w.tier.cashback_bps)),t('Available',egp(w.available_minor)),t('Ledger balance',egp(a.ledger_balance_minor)),t('Reserved',egp(w.reserved_minor)),t('Pending',egp(w.pending_minor)),t('Lifetime spending',egp(a.lifetime_spend_minor))));
  if(can('manager')){var lb=h('div');main.appendChild(h('div',{cls:'card'},h('p',{cls:'k',text:'Personal wallet link'}),h('p',{cls:'muted',text:'Opens their LACED Cash page without signing in. Valid 30 days.'}),
      h('div',{cls:'row'},h('button',{cls:'b',text:'Send on WhatsApp',on:{click:async function(){lb.textContent='';try{var l=await api('/customers/'+id+'/link');if(l.whatsapp_url)window.open(l.whatsapp_url,'_blank','noopener');else{await navigator.clipboard.writeText(l.message);lb.appendChild(msg('No valid phone — message copied instead.',true))}}catch(err){lb.appendChild(msg(err.message))}}}}),
        h('button',{cls:'b g',text:'Copy link',on:{click:async function(){lb.textContent='';try{var l=await api('/customers/'+id+'/link');await navigator.clipboard.writeText(l.url);lb.appendChild(msg('Link copied.',true))}catch(err){lb.appendChild(msg(err.message))}}}})),lb));
    var amt=h('input',{placeholder:'Amount in EGP, e.g. 150 or -150'}),why=h('input',{placeholder:'Reason (required)'}),box=h('div');
    main.appendChild(h('div',{cls:'card'},h('p',{cls:'k',text:'Manual adjustment'}),h('form',{cls:'row',on:{submit:async function(e){e.preventDefault();box.textContent='';var m=toMinor(amt.value);if(!m){box.appendChild(msg('Enter an amount like 150 or -150'));return}
      if(!confirm((m>0?'Add ':'Deduct ')+egp(Math.abs(m))+'?'))return;try{await api('/customers/'+id+'/adjust',{method:'POST',body:{amount_minor:m,reason:why.value,idempotency_key:crypto.randomUUID()}});route()}catch(err){box.appendChild(msg(err.message))}}}},amt,why,h('button',{cls:'b',text:'Apply'})),box))}
  if(can('owner')){var prog=await api('/program');var sel=h('select',{},prog.tiers.map(function(x){var o=h('option',{value:x.code,text:x.name});if(x.code===a.tier_code)o.selected=true;return o}));var why2=h('input',{placeholder:'Reason (required)'}),box2=h('div');
    main.appendChild(h('div',{cls:'card'},h('p',{cls:'k',text:'Change tier (owner only)'}),h('form',{cls:'row',on:{submit:async function(e){e.preventDefault();box2.textContent='';if(!confirm('Change tier to '+sel.value+'?'))return;try{await api('/customers/'+id+'/tier',{method:'POST',body:{tier:sel.value,reason:why2.value}});route()}catch(err){box2.appendChild(msg(err.message))}}}},sel,why2,h('button',{cls:'b',text:'Change tier'})),box2));
    var why3=h('input',{placeholder:'Reason (required)'}),box3=h('div'),next=a.status==='active'?'suspended':'active';
    main.appendChild(h('div',{cls:'card'},h('p',{cls:'k',text:a.status==='active'?'Suspend membership (blocks redemptions and new cashback)':'Reactivate membership'}),h('form',{cls:'row',on:{submit:async function(e){e.preventDefault();box3.textContent='';try{await api('/customers/'+id+'/status',{method:'POST',body:{status:next,reason:why3.value}});route()}catch(err){box3.appendChild(msg(err.message))}}}},why3,h('button',{cls:'b g',text:a.status==='active'?'Suspend':'Reactivate'})),box3))}
  main.appendChild(h('h2',{text:'Ledger'}));main.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['Date','Type','Description','By','Amount'].map(function(x){return h('th',{text:x})})),
    d.ledger.map(function(l){return h('tr',{},h('td',{text:dt(l.created_at)}),h('td',{text:l.entry_type.replace(/_/g,' ')}),h('td',{text:l.description}),h('td',{cls:'muted',text:l.actor}),h('td',{cls:'num '+(l.amount_minor<0?'warn':'okc'),text:egp(l.amount_minor)}))}))));
  main.appendChild(h('h2',{text:'Orders'}));main.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['Order','Placed','Delivery','Payment','Eligible','Rate','Cashback','Status'].map(function(x){return h('th',{text:x})})),
    d.orders.map(function(o){return h('tr',{cls:'click',on:{click:function(){go('orders',encodeURIComponent(o.shopify_order_name||o.shopify_order_id))}}},h('td',{text:o.shopify_order_name||o.shopify_order_id}),h('td',{text:dt(o.placed_at)}),h('td',{text:o.delivery_status}),h('td',{text:o.payment_confirmed?'confirmed ('+o.payment_source+')':'pending'}),h('td',{cls:'num',text:egp(o.eligible_amount_minor)}),h('td',{text:pct(o.cashback_rate_bps)}),h('td',{cls:'num',text:egp(o.cashback_credited_minor)}),h('td',{},h('span',{cls:'pill',text:o.cashback_status})))}))));
  main.appendChild(h('h2',{text:'Audit trail'}));main.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['Date','Action','By','Details'].map(function(x){return h('th',{text:x})})),
    d.audit.map(function(g){return h('tr',{},h('td',{text:dt(g.created_at)}),h('td',{text:g.action}),h('td',{text:g.actor_email||''}),h('td',{cls:'muted',text:JSON.stringify(g.details)}))}))))}

async function orders(q){main.appendChild(h('h1',{text:'Order lookup'}));var inp=h('input',{placeholder:'Shopify order number, e.g. #1042',value:q?decodeURIComponent(q):''});
  main.appendChild(h('form',{cls:'row',on:{submit:function(e){e.preventDefault();go('orders',encodeURIComponent(inp.value))}}},inp,h('button',{cls:'b',text:'Look up'})));if(!q)return;
  var rows=await api('/orders?q='+q);if(!rows.length){main.appendChild(h('p',{cls:'muted',text:'No order found. It appears here after Shopify sends the order webhook.'}));return}
  rows.forEach(function(r){var o=r.order,box=h('div');var line=function(k,v){return h('tr',{},h('th',{text:k}),h('td',{text:v}))};
    main.appendChild(h('div',{cls:'card'},h('h2',{style:'margin-top:0',text:(o.shopify_order_name||o.shopify_order_id)+'  ·  '+o.cashback_status.replace('_',' ')}),
      h('table',{},line('Customer',r.customer?(r.customer.name+' · '+(r.customer.email||'')+' · '+(r.customer.phone||'')):'Guest checkout (no member)'),line('Payment method',o.payment_method),
        line('Merchandise (before discounts)',egp(o.gross_merchandise_minor)),line('Discounts',egp(o.discounts_minor)),line('Shipping (excluded)',egp(o.shipping_minor)),line('VAT removed',egp(o.tax_excluded_minor)),
        line('Eligible at order',egp(o.original_eligible_minor)),line('Eligible now (after refunds)',egp(o.eligible_amount_minor)),line('Rate (locked at order)',pct(o.cashback_rate_bps)+' · '+(o.tier_at_order||'')),
        line('Cashback calculation',egp(o.eligible_amount_minor)+' × '+pct(o.cashback_rate_bps)+' = '+egp(r.cashback_full_minor)),line('Cashback credited',egp(o.cashback_credited_minor)),
        line('Delivery',o.delivery_status+(o.delivery_source?' (via '+o.delivery_source+')':'')),
        line('Payment',o.payment_confirmed?'confirmed via '+o.payment_source+' · '+dt(o.payment_confirmed_at):'not confirmed'),line('Shopify status',(o.shopify_financial_status||'')+(o.shopify_cancelled_at?' · CANCELLED':'')),
        line('Why not credited',o.ineligible_reason||'—'),line('Credit after',o.credit_after?dt(o.credit_after):'—'),o.cap_violation?line('Warning','LACED Cash used above the cap'):null),
      h('h2',{text:'Transactions'}),r.ledger.length?h('table',{},r.ledger.map(function(l){return h('tr',{},h('td',{text:dt(l.created_at)}),h('td',{text:l.description}),h('td',{cls:'num',text:egp(l.amount_minor)}))})):h('p',{cls:'muted',text:'None yet.'}),
      can('manager')?confirmForm(o,box):null,box))})}
function confirmForm(o,box){var del=h('select',{},[['','Delivery: no change'],['delivered','Mark delivered'],['failed','Mark failed'],['returned','Mark returned'],['pending','Back to pending']].map(function(x){return h('option',{value:x[0],text:x[1]})}));
  var pay=h('select',{},[['','Payment: no change'],['true','Payment received'],['false','Payment NOT received']].map(function(x){return h('option',{value:x[0],text:x[1]})}));var why=h('input',{placeholder:'Reason (required)'});
  return h('div',{},h('h2',{text:'Manual confirmation'}),h('p',{cls:'muted',text:'Delivery and payment come from Shopify automatically (COD: fulfilled + marked paid; or the shipment marked delivered). Use this only to correct an order by hand.'}),
    h('form',{cls:'row',on:{submit:async function(e){e.preventDefault();box.textContent='';try{await api('/orders/'+o.id+'/confirm',{method:'POST',body:{delivery:del.value||null,payment:pay.value===''?null:pay.value==='true',reason:why.value}});route()}catch(err){box.appendChild(msg(err.message))}}}},del,pay,why,h('button',{cls:'b',text:'Save'})))}


var RULES=[['paid_fulfilled','Fulfilled and marked paid (safest)'],['fulfilled','Fulfilled / shipped, even if not marked paid'],['not_cancelled','Every order that was not cancelled or refunded']];
function yearsAgo(n){var d=new Date();d.setFullYear(d.getFullYear()-n);return d.toISOString().slice(0,10)}
async function past(){main.appendChild(h('h1',{text:'Cashback on past orders'}));
  if(!can('owner')){main.appendChild(msg('Only the owner can use this.'));return}
  main.appendChild(h('p',{cls:'muted',text:'Give LACED Cash to customers for orders they placed before the Members Club existed. Nothing is credited until step 3, and you see the full cost first.'}));
  var ov=await api('/import');var live=(ov.runs||[]).find(function(r){return !r.expired_at});
  // Step 1
  var since=h('input',{type:'date',value:yearsAgo(3)});var p1=h('div');
  main.appendChild(h('div',{cls:'card'},h('h2',{style:'margin-top:0',text:'1 · Copy orders from Shopify'}),
    h('p',{cls:'muted',text:ov.staged?('Copied so far: '+ov.staged+' orders ('+dt(ov.oldest)+' → '+dt(ov.newest)+'). Running it again only refreshes them.'):'Nothing copied yet.'}),
    h('form',{cls:'row',on:{submit:async function(e){e.preventDefault();p1.textContent='';var cur=null,total=0,btn=e.target.querySelector('button');btn.disabled=true;
      try{do{var r=await api('/import/fetch',{method:'POST',body:{since:since.value,cursor:cur}});cur=r.next_cursor;total=r.total;p1.textContent='Copied '+total+' orders…'}while(cur);
        p1.textContent='Done: '+total+' orders copied.';route()}catch(err){p1.appendChild(msg(err.message))}finally{btn.disabled=false}}}},
      h('label',{},'From ',since),h('button',{cls:'b',text:'Copy orders'})),p1));
  if(!ov.staged)return;
  // Status breakdown
  main.appendChild(h('div',{cls:'card'},h('h2',{style:'margin-top:0',text:'What the copied orders look like in Shopify'}),
    h('div',{cls:'scroll'},h('table',{},h('tr',{},['Payment','Fulfilment','Cancelled','Orders'].map(function(x){return h('th',{text:x})})),
      (ov.by_status||[]).map(function(b){return h('tr',{},h('td',{text:b.financial}),h('td',{text:b.fulfillment}),h('td',{text:b.cancelled?'yes':''}),h('td',{cls:'num',text:String(b.n)}))})))));
  // Step 2
  var rule=h('select',{},RULES.map(function(r){return h('option',{value:r[0],text:r[1]})}));var p2=h('div');
  async function preview(){p2.textContent='Calculating…';try{var rows=[];for(var y=1;y<=3;y++){var r=await api('/import/preview?since='+yearsAgo(y)+'&rule='+rule.value);r.years=y;rows.push(r)}
    p2.textContent='';p2.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['Period','Orders','Customers','With phone','Sales counted','LACED Cash to give','Average / customer','Biggest','Tiers after'].map(function(x){return h('th',{text:x})})),
      rows.map(function(r){var t=r.resulting_tiers||{};return h('tr',{},h('td',{text:'Last '+r.years+' year'+(r.years>1?'s':'')}),h('td',{cls:'num',text:String(r.orders)}),h('td',{cls:'num',text:String(r.customers)}),h('td',{cls:'num',text:String(r.customers_with_phone)}),
        h('td',{cls:'num',text:egp(r.eligible_minor)}),h('td',{cls:'num okc',text:egp(r.cashback_minor)}),h('td',{cls:'num',text:egp(r.avg_cashback_minor)}),h('td',{cls:'num',text:egp(r.max_cashback_minor)}),
        h('td',{text:Object.keys(t).map(function(k){return k+' '+t[k]}).join(' · ')}))}))));
    p2.appendChild(h('p',{cls:'muted',text:'Customers move up tiers as their past orders are counted (in date order), so later orders can earn more than 5%. Orders without a customer (no phone or email) are not included.'}))}catch(err){p2.textContent='';p2.appendChild(msg(err.message))}}
  main.appendChild(h('div',{cls:'card'},h('h2',{style:'margin-top:0',text:'2 · Preview the cost (nothing is credited)'}),h('div',{cls:'row'},h('label',{},'Which orders count: ',rule),h('button',{cls:'b',text:'Calculate',on:{click:preview}})),p2));
  // Step 3
  var p3=h('div');
  if(live&&live.finished_at){
    p3.appendChild(msg('Applied on '+dt(live.finished_at)+': '+live.orders_applied+' orders. Unused LACED Cash from it expires on '+dt(live.expires_at)+'.',true));
  }else{
    var yrs=h('select',{},[1,2,3].map(function(y){return h('option',{value:String(y),text:'Last '+y+' year'+(y>1?'s':'')})}));var rule3=h('select',{},RULES.map(function(r){return h('option',{value:r[0],text:r[1]})}));
    var days=h('input',{type:'number',min:'7',max:'365',value:'60',style:'width:80px'});var conf=h('input',{placeholder:'Type CONFIRM'});var out3=h('div');
    p3.appendChild(h('p',{cls:'muted',text:live?'An import was started but not finished. Press the button to continue it.':'This credits real LACED Cash to customers. It cannot be undone in one click (you can still adjust individual wallets).'}));
    p3.appendChild(h('form',{cls:'row',on:{submit:async function(e){e.preventDefault();out3.textContent='';var btn=e.target.querySelector('button');btn.disabled=true;
      try{var run=live&&!live.finished_at?live:await api('/import/start',{method:'POST',body:{since:yearsAgo(Number(yrs.value)),rule:rule3.value,expiry_days:Number(days.value),confirm:conf.value}});
        var r;do{r=await api('/import/apply',{method:'POST',body:{run:run.id}});out3.textContent='Applied '+r.applied+' orders, '+(r.remaining||0)+' left…'}while(!r.done);
        out3.textContent='';route()}catch(err){out3.appendChild(msg(err.message))}finally{btn.disabled=false}}}},
      live?null:yrs,live?null:rule3,live?null:h('label',{},'Expires after ',days,' days'),live?null:conf,h('button',{cls:'b',text:live?'Continue':'Give the LACED Cash'})));p3.appendChild(out3)}
  main.appendChild(h('div',{cls:'card'},h('h2',{style:'margin-top:0',text:'3 · Give the LACED Cash'}),p3));
  // Step 4
  if(live&&live.finished_at){var sendc=h('input',{placeholder:'Type SEND'});var p4=h('div');var n=(live.summary&&live.summary.customers_with_phone)||0;
    main.appendChild(h('div',{cls:'card'},h('h2',{style:'margin-top:0',text:'4 · Tell them on WhatsApp'}),
      h('p',{cls:'muted',text:'One message per customer with their balance and expiry date. Worded as an account update, so it should cost about EGP 0.2 each (EGP 3–3.5 if Meta treats it as marketing); roughly '+n+' customers. Needs WhatsApp to be set up (WhatsApp tab).'}),
      h('form',{cls:'row',on:{submit:async function(e){e.preventDefault();p4.textContent='';try{var r=await api('/import/welcome',{method:'POST',body:{run:live.id,confirm:sendc.value}});p4.appendChild(msg('Queued '+r.queued+' messages. They go out over the next few minutes.',true))}catch(err){p4.appendChild(msg(err.message))}}}},sendc,h('button',{cls:'b',text:'Send messages'})),p4))}
}
async function wa(){main.appendChild(h('h1',{text:'WhatsApp messages'}));var d=await api('/notifications');
  main.appendChild(d.configured?msg('Connected. Messages go out automatically.',true):msg('Not connected yet: add YCLOUD_API_KEY (secret) and WHATSAPP_FROM to the Worker settings. Messages are kept for a while and sent once it is connected.'));
  var c=d.counts||{};main.appendChild(h('div',{cls:'grid'},['sent','pending','skipped','failed'].map(function(k){return h('div',{cls:'tile'},h('p',{cls:'k',text:k+' (30 days)'}),h('p',{cls:'v'+(k==='failed'&&c[k]?' warn':''),text:String(c[k]||0)}))})));
  var box=h('div');
  main.appendChild(h('div',{cls:'row'},can('manager')?h('button',{cls:'b',text:'Send due messages now',on:{click:async function(){box.textContent='';try{var r=await api('/notifications/send',{method:'POST'});box.appendChild(msg(JSON.stringify(r),true))}catch(err){box.appendChild(msg(err.message))}}}}):null,
    can('owner')&&d.configured?h('button',{cls:'b g',text:'Submit message templates to Meta',on:{click:async function(){box.textContent='';try{var r=await api('/notifications/templates',{method:'POST'});box.appendChild(msg(r.map(function(x){return x.name+': '+(x.error||x.status)}).join(' · '),true))}catch(err){box.appendChild(msg(err.message))}}}}):null));main.appendChild(box);
  main.appendChild(h('h2',{text:'Message texts (Arabic)'}));
  d.templates.forEach(function(t){main.appendChild(h('div',{cls:'card'},h('b',{text:t.name+' · '+t.category}),h('pre',{style:'white-space:pre-wrap;direction:rtl;text-align:right;font-family:inherit',text:t.body})))});
  main.appendChild(h('h2',{text:'Recent'}));
  main.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['When','Customer','Type','Order','Status','Note'].map(function(x){return h('th',{text:x})})),
    (d.recent||[]).map(function(n){return h('tr',{},h('td',{text:dt(n.created_at)}),h('td',{text:n.customer||''}),h('td',{text:n.kind.replace('_',' ')}),h('td',{text:n.order_name||''}),h('td',{text:n.status}),h('td',{cls:'muted',text:n.last_error||''}))}))))}

async function settings(){var d=await api('/program');var s=d.settings,ro=!can('owner');main.appendChild(h('h1',{text:'Programme settings'}));
  if(ro)main.appendChild(h('p',{cls:'muted',text:'Only the owner can change these.'}));
  var tierRows=d.tiers.map(function(t){var r={code:t.code,name:h('input',{value:t.name}),thr:h('input',{value:String(t.threshold_minor/100)}),rate:h('input',{value:String(t.cashback_bps/100)}),fs:h('input',{type:'checkbox'}),act:h('input',{type:'checkbox'})};r.fs.checked=t.free_shipping;r.act.checked=t.is_active;return r});
  main.appendChild(h('h2',{text:'Tiers'}));main.appendChild(h('div',{cls:'scroll'},h('table',{},h('tr',{},['Tier','Lifetime spending to unlock (EGP)','Cashback %','Free shipping','Active'].map(function(x){return h('th',{text:x})})),
    tierRows.map(function(r){return h('tr',{},h('td',{},r.name),h('td',{},r.thr),h('td',{},r.rate),h('td',{},r.fs),h('td',{},r.act))}))));
  var f={min:h('input',{value:String(s.redemption_min_minor/100)}),cap:h('input',{value:String(s.redemption_cap_bps/100)}),exp:h('input',{value:String(s.redemption_expiry_hours)}),hold:h('input',{value:String(s.cashback_hold_days)}),
    tax:h('input',{type:'checkbox'}),en:h('input',{type:'checkbox'}),fse:h('input',{type:'checkbox'})};f.tax.checked=s.exclude_included_tax;f.en.checked=s.program_enabled;f.fse.checked=s.free_shipping_enforced;
  var lab=function(t,el,hint){return h('label',{style:'display:block;margin:12px 0'},h('span',{cls:'k',text:t}),el,hint?h('span',{cls:'muted',style:'display:block;font-size:12px;margin-top:4px',text:hint}):null)};
  main.appendChild(h('h2',{text:'Rules'}));main.appendChild(h('div',{cls:'card'},lab('Programme enabled',f.en,'Turning this off stops new cashback and redemptions.'),lab('Minimum redemption (EGP)',f.min),lab('Maximum share of an order paid with LACED Cash (%)',f.cap),
    lab('Code valid for (hours)',f.exp),lab('Extra waiting days after delivery + payment before cashback is available',f.hold,'0 = credited as soon as delivery and payment are confirmed.'),
    lab('Remove VAT from tax-inclusive prices before cashback',f.tax),lab('Free shipping is live at checkout',f.fse,'Tick ONLY after the free-shipping discount function is active in Shopify. Customers see “free shipping active” only when this is on.')));
  var box=h('div');main.appendChild(box);
  if(!ro)main.appendChild(h('button',{cls:'b',text:'Save programme',on:{click:async function(){box.textContent='';var tiers=tierRows.map(function(r){return{code:r.code,name:r.name.value,threshold_minor:toMinor(r.thr.value),cashback_bps:Math.round(Number(r.rate.value)*100),free_shipping:r.fs.checked,is_active:r.act.checked}});
    if(tiers.some(function(t){return t.threshold_minor===null||!(t.cashback_bps>=0)})){box.appendChild(msg('Check the tier numbers.'));return}
    var settings={program_enabled:f.en.checked,redemption_min_minor:toMinor(f.min.value),redemption_cap_bps:Math.round(Number(f.cap.value)*100),redemption_expiry_hours:Number(f.exp.value),cashback_hold_days:Number(f.hold.value),exclude_included_tax:f.tax.checked,free_shipping_enforced:f.fse.checked};
    if(!confirm('Save programme changes? New rates apply to orders placed from now on.'))return;try{await api('/program',{method:'PUT',body:{settings:settings,tiers:tiers}});box.appendChild(msg('Saved.',true))}catch(e){box.appendChild(msg(e.message))}}}}));
  main.appendChild(h('h2',{text:'Admins'}));main.appendChild(h('table',{},h('tr',{},h('th',{text:'Email'}),h('th',{text:'Role'})),d.admins.map(function(a){return h('tr',{},h('td',{text:a.email}),h('td',{text:a.role}))})));
  if(!ro){var em=h('input',{placeholder:'email'}),rl=h('select',{},['viewer','manager','owner','remove'].map(function(x){return h('option',{value:x,text:x})})),b2=h('div');
    main.appendChild(h('form',{cls:'row',style:'margin-top:10px',on:{submit:async function(e){e.preventDefault();b2.textContent='';try{await api('/admins',{method:'POST',body:{email:em.value,role:rl.value==='remove'?null:rl.value}});route()}catch(err){b2.appendChild(msg(err.message))}}}},em,rl,h('button',{cls:'b',text:'Save admin'})));main.appendChild(b2)}}

function showLogin(){document.getElementById('shell').hidden=true;document.getElementById('login').hidden=false}
async function start(){try{me=await api('/me')}catch(e){showLogin();var m=document.getElementById('lmsg');m.textContent='';if(e.message==='forbidden')m.appendChild(msg('This account has no Members Club access.'));return}
  document.getElementById('login').hidden=true;document.getElementById('shell').hidden=false;document.getElementById('who').textContent=me.email+' · '+me.role;route()}
document.getElementById('lf').addEventListener('submit',async function(e){e.preventDefault();var m=document.getElementById('lmsg');m.textContent='';
  var r=await sb.auth.signInWithPassword({email:document.getElementById('le').value,password:document.getElementById('lp').value});if(r.error){m.appendChild(msg('Wrong email or password.'));return}start()});
document.getElementById('out').addEventListener('click',async function(){await sb.auth.signOut();showLogin()});
sb.auth.getSession().then(function(r){if(r.data.session)start();else showLogin()});
})();
</script></body></html>`;
}
