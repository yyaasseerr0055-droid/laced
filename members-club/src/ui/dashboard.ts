// MY LACED MEMBERSHIP — rendered inside the store theme through the Shopify app proxy (/apps/members).
// All customer data is loaded from the signed API and inserted with textContent (never innerHTML).

export type PublicProgram = {
  tiers: { code: string; name: string; threshold_minor: number; cashback_bps: number; free_shipping: boolean }[];
  min_minor: number; cap_bps: number; expiry_hours: number; enabled: boolean;
};

const esc = (s: string) => s.replace(/[&"<>']/g, (ch) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;", "'": "&#39;" })[ch]!);
const egp = (minor: number) => {
  const a = Math.abs(minor), c = a % 100;
  return `EGP ${Math.floor(a / 100).toLocaleString("en-US")}${c ? "." + String(c).padStart(2, "0") : ""}`;
};
const pct = (bps: number) => `${bps % 100 ? (bps / 100).toFixed(2) : bps / 100}%`;

/** "How it works", tiers and FAQ — shown to everyone, signed in or not. */
function explainer(p: PublicProgram | null | undefined, opts: { showSignIn: boolean }) {
  const tiers = p?.tiers?.length ? p.tiers : [
    { code: "silver", name: "Silver", threshold_minor: 0, cashback_bps: 500, free_shipping: false },
    { code: "gold", name: "Gold", threshold_minor: 500000, cashback_bps: 600, free_shipping: false },
    { code: "platinum", name: "Platinum", threshold_minor: 1500000, cashback_bps: 700, free_shipping: false },
    { code: "black", name: "Black", threshold_minor: 3000000, cashback_bps: 800, free_shipping: false },
  ];
  const base = tiers[0];
  const min = p?.min_minor ?? 10000, cap = p?.cap_bps ?? 1000;
  const example = Math.floor((500000 * base.cashback_bps) / 10000);
  const rows = tiers.map((t, i) => `<tr><td><span class="lmc-dot lmc-dot-${i}"></span>${esc(t.name)}</td>
      <td>${t.threshold_minor ? "From " + esc(egp(t.threshold_minor)) : "Your first order"}</td>
      <td class="lmc-strong">${esc(pct(t.cashback_bps))}</td></tr>`).join("");
  const faq: [string, string][] = [
    ["Do I need to sign up?", "No. Every LACED order counts automatically — your LACED Cash is saved to the phone number or email you order with."],
    ["When do I get my LACED Cash?", `As soon as your order is delivered and paid. We'll send you a WhatsApp message with your balance and a personal link.`],
    ["How do I use it?", `Open your link (or this page), choose an amount from ${esc(egp(min))}, and you get a one-time code to paste at checkout. It can cover up to ${esc(pct(cap))} of an order.`],
    ["Does it expire? Can my level go down?", "Your level is for life — it never drops because of time. Codes you create are valid for " + (p?.expiry_hours ?? 48) + " hours; unused codes go straight back to your balance."],
    ["Anything else?", "LACED Cash isn't cash and can't be withdrawn, and it can't be combined with promo codes. Returned or refunded items reduce the LACED Cash earned on them."],
  ];
  return `<section class="lmc-how">
  <p class="lmc-label lmc-center">How it works</p>
  <h2 class="lmc-h2 lmc-center">Real money back. No points. No sign-up.</h2>
  <ol class="lmc-steps">
    <li><span>1</span><div><b>Order as usual</b><p>Shop LACED like you always do — cash on delivery is fine.</p></div></li>
    <li><span>2</span><div><b>Get it delivered</b><p>Once your order is delivered and paid, ${esc(pct(base.cashback_bps))} or more comes back to you as LACED Cash.</p></div></li>
    <li><span>3</span><div><b>Spend it next time</b><p>1 LACED Cash = 1 EGP off your next order. Example: a ${esc(egp(500000))} order earns ${esc(egp(example))}.</p></div></li>
  </ol>
  <p class="lmc-label" style="margin-top:34px">The more you shop, the more you earn</p>
  <table class="lmc-tiers"><thead><tr><th>Level</th><th>Unlocks at (lifetime)</th><th>Back on every order</th></tr></thead><tbody>${rows}</tbody></table>
  <p class="lmc-note">Levels are based on everything you've ever spent at LACED and never expire.</p>
  ${opts.showSignIn ? `<div class="lmc-center" style="margin:28px 0 6px"><a class="lmc-btn" href="/account/login?return_url=/apps/members">See my balance</a><p class="lmc-note">Already ordered? Sign in with the email you used — or open the link we sent you on WhatsApp.</p></div>` : ""}
  <p class="lmc-label" style="margin-top:34px">Questions</p>
  <div class="lmc-faq">${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${a}</p></details>`).join("")}</div>
</section>`;
}

export function dashboardLiquid(opts: { loggedIn: boolean; csrf?: string; program?: PublicProgram | null }): string {
  if (!opts.loggedIn) {
    return `{% raw %}${STYLE}
<div class="lmc"><section class="lmc-hero lmc-center">
  <p class="lmc-eyebrow">LACED MEMBERS CLUB</p>
  <h1 class="lmc-display">Every pair pays you back.</h1>
  <p class="lmc-lead">Get money back on every LACED order as LACED Cash — real EGP to spend on your next pair. It's automatic: nothing to sign up for.</p>
</section>${explainer(opts.program, { showSignIn: true })}</div>{% endraw %}`;
  }
  return `{% raw %}${STYLE}
<div class="lmc" id="lmc" data-csrf="${escapeAttr(opts.csrf ?? "")}">
  <div id="lmc-loading" class="lmc-hero"><div class="lmc-skel" style="width:40%"></div><div class="lmc-skel" style="width:70%;height:42px"></div><div class="lmc-skel" style="width:55%"></div></div>
  <div id="lmc-error" class="lmc-hero lmc-center" hidden>
    <p class="lmc-eyebrow">LACED MEMBERS CLUB</p>
    <p class="lmc-lead">We couldn't load your membership right now.</p>
    <button class="lmc-btn" type="button" id="lmc-retry">Try again</button>
  </div>
  <div id="lmc-app" hidden>
    <p class="lmc-eyebrow lmc-center">WELCOME TO LACED MEMBERS CLUB</p>

    <section class="lmc-card" aria-label="Membership card">
      <div class="lmc-card-top"><span class="lmc-mark">LACED</span><span class="lmc-status" data-f="status"></span></div>
      <p class="lmc-tier" data-f="tierTitle"></p>
      <div class="lmc-card-bottom">
        <div><p class="lmc-label">Member</p><p class="lmc-name" data-f="name"></p></div>
        <div class="lmc-right"><p class="lmc-label">Cashback rate</p><p class="lmc-rate" data-f="rate"></p></div>
      </div>
    </section>

    <section class="lmc-block">
      <p class="lmc-label">Your LACED Cash</p>
      <p class="lmc-amount" data-f="available"></p>
      <p class="lmc-note" data-f="earnedLine"></p>
      <p class="lmc-note lmc-expiring" data-f="expiringLine" hidden></p>
      <div class="lmc-stats">
        <div><p class="lmc-label">Pending</p><p class="lmc-stat" data-f="pending"></p></div>
        <div><p class="lmc-label">Total earned</p><p class="lmc-stat" data-f="earned"></p></div>
        <div><p class="lmc-label">Total used</p><p class="lmc-stat" data-f="redeemed"></p></div>
      </div>
      <div id="lmc-code" class="lmc-code" hidden>
        <p class="lmc-label">Your LACED Cash code</p>
        <p class="lmc-code-value" data-f="code"></p>
        <p class="lmc-note" data-f="codeInfo"></p>
        <div class="lmc-row"><button class="lmc-btn" type="button" id="lmc-copy">Copy code</button><button class="lmc-btn lmc-ghost" type="button" id="lmc-cancel">Cancel code</button></div>
      </div>
      <form id="lmc-redeem" class="lmc-redeem" hidden>
        <label class="lmc-label" for="lmc-amt">Use LACED Cash on your next order</label>
        <div class="lmc-row"><span class="lmc-prefix">EGP</span><input id="lmc-amt" inputmode="numeric" pattern="[0-9]*" autocomplete="off" required></div>
        <p class="lmc-note" data-f="redeemHint"></p>
        <p class="lmc-err" data-f="redeemErr" role="alert"></p>
        <button class="lmc-btn" type="submit" id="lmc-redeem-btn">Create my code</button>
      </form>
      <p class="lmc-note" data-f="redeemLocked"></p>
    </section>

    <section class="lmc-block">
      <p class="lmc-label">Membership progress</p>
      <p class="lmc-big" data-f="progressTitle"></p>
      <div class="lmc-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span data-f="bar"></span></div>
      <div class="lmc-row lmc-between lmc-note"><span data-f="lifetime"></span><span data-f="nextThreshold"></span></div>
    </section>

    <section class="lmc-block">
      <p class="lmc-label">Your benefits</p>
      <ul class="lmc-list" data-f="benefits"></ul>
    </section>

    <section class="lmc-block">
      <p class="lmc-label">Activity</p>
      <ul class="lmc-tx" data-f="tx"></ul>
      <p class="lmc-note" data-f="txEmpty" hidden>No activity yet. Your first delivered order starts your LACED Cash.</p>
    </section>
    ${explainer(opts.program, { showSignIn: false })}
  </div>
</div>
<script>${SCRIPT}</script>{% endraw %}`;
}

function escapeAttr(s: string) {
  return s.replace(/[&"<>]/g, (ch) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[ch]!);
}

const STYLE = `<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
.lmc{--ink:#0b0b0b;--ivory:#f5f1e8;--paper:#fbf9f4;--gold:#bfa46a;--gold-soft:#d9c9a3;--mute:#6f6a60;--line:#e4ddcd;
  font-family:Inter,system-ui,sans-serif;color:var(--ink);background:var(--paper);max-width:720px;margin:0 auto;padding:28px 18px 64px;line-height:1.5}
.lmc *{box-sizing:border-box}.lmc [hidden]{display:none!important}
.lmc-center{text-align:center}.lmc-eyebrow{letter-spacing:.32em;font-size:11px;font-weight:600;color:var(--mute);margin:0 0 18px}
.lmc-display{font-family:"Cormorant Garamond",Georgia,serif;font-weight:500;font-size:40px;line-height:1.05;margin:0 0 14px}
.lmc-lead{color:var(--mute);max-width:420px;margin:0 auto 22px}
.lmc-hero{padding:44px 8px}
.lmc-card{background:var(--ink);color:var(--ivory);border-radius:18px;padding:22px 22px 20px;aspect-ratio:1.586;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 18px 40px -24px rgba(0,0,0,.6);border:1px solid #232019}
.lmc-card-top,.lmc-card-bottom{display:flex;justify-content:space-between;align-items:flex-end;gap:12px}
.lmc-card-top{align-items:center}
.lmc-mark{font-family:"Cormorant Garamond",Georgia,serif;letter-spacing:.38em;font-size:16px;color:var(--gold-soft)}
.lmc-status{font-size:10px;letter-spacing:.24em;border:1px solid var(--gold);color:var(--gold-soft);padding:4px 9px;border-radius:999px;text-transform:uppercase}
.lmc-tier{font-family:"Cormorant Garamond",Georgia,serif;font-size:34px;letter-spacing:.14em;margin:0;color:var(--gold-soft)}
.lmc-card .lmc-label{color:#a59f92}.lmc-name{margin:2px 0 0;font-size:15px;letter-spacing:.06em;text-transform:uppercase}
.lmc-rate{margin:2px 0 0;font-size:22px;font-weight:500}.lmc-right{text-align:right}
.lmc-block{border-top:1px solid var(--line);padding:26px 2px 6px;margin-top:26px}
.lmc-label{font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:var(--mute);margin:0 0 6px;font-weight:600}
.lmc-amount{font-family:"Cormorant Garamond",Georgia,serif;font-size:52px;line-height:1;margin:4px 0 8px}
.lmc-big{font-family:"Cormorant Garamond",Georgia,serif;font-size:26px;margin:2px 0 14px}
.lmc-note{color:var(--mute);font-size:13px;margin:6px 0}
.lmc-expiring{color:#8a6d2f;font-weight:600}
.lmc-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:18px}
.lmc-stat{font-size:17px;font-weight:500;margin:0}.lmc-stats .lmc-label{letter-spacing:.12em;white-space:nowrap}
.lmc-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.lmc-between{justify-content:space-between}
.lmc-btn{appearance:none;border:1px solid var(--ink);background:var(--ink);color:var(--ivory);padding:13px 22px;border-radius:999px;font:600 12px Inter,sans-serif;letter-spacing:.2em;text-transform:uppercase;cursor:pointer;text-decoration:none;display:inline-block}
.lmc-btn:disabled{opacity:.5;cursor:default}.lmc-ghost{background:transparent;color:var(--ink)}
.lmc-redeem{margin-top:22px}.lmc-redeem .lmc-row{border:1px solid var(--line);border-radius:12px;padding:4px 14px;background:#fff;margin:8px 0}
.lmc-prefix{color:var(--mute);font-size:14px}.lmc-redeem input{border:0;outline:0;font-size:22px;padding:10px 0;flex:1;min-width:0;background:transparent}
.lmc-err{color:#8a2a1f;font-size:13px;min-height:1em;margin:4px 0 12px}
.lmc-code{margin-top:22px;border:1px solid var(--gold);border-radius:14px;padding:18px;background:#fff}
.lmc-code-value{font-family:ui-monospace,Menlo,monospace;font-size:24px;letter-spacing:.12em;margin:4px 0}
.lmc-bar{height:4px;background:var(--line);border-radius:4px;overflow:hidden}.lmc-bar span{display:block;height:100%;background:var(--gold);width:0;transition:width .6s ease}
.lmc-list{list-style:none;margin:0;padding:0}.lmc-list li{padding:12px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:12px;font-size:14px}
.lmc-list li span:last-child{color:var(--mute);text-align:right}
.lmc-tx{list-style:none;margin:0;padding:0}.lmc-tx li{display:flex;justify-content:space-between;gap:14px;padding:14px 0;border-bottom:1px solid var(--line)}
.lmc-tx .t{font-size:14px;margin:0}.lmc-tx .d{font-size:12px;color:var(--mute);margin:2px 0 0}.lmc-tx .a{font-weight:600;white-space:nowrap}
.lmc-tx .neg{color:var(--mute)}
.lmc-skel{height:16px;background:linear-gradient(90deg,#eee8db,#f6f1e6,#eee8db);background-size:200% 100%;animation:lmcs 1.4s infinite;border-radius:6px;margin:14px auto}
@keyframes lmcs{to{background-position:-200% 0}}
.lmc-h2{font-family:"Cormorant Garamond",Georgia,serif;font-weight:500;font-size:30px;line-height:1.15;margin:4px 0 22px}
.lmc-how{border-top:1px solid var(--line);margin-top:34px;padding-top:30px}
.lmc-steps{list-style:none;margin:0;padding:0;display:grid;gap:16px}
.lmc-steps li{display:flex;gap:14px;align-items:flex-start;background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px}
.lmc-steps span{flex:0 0 30px;height:30px;border-radius:50%;background:var(--ink);color:var(--gold-soft);display:flex;align-items:center;justify-content:center;font-family:"Cormorant Garamond",Georgia,serif;font-size:17px}
.lmc-steps b{display:block;font-size:15px;margin-top:4px}.lmc-steps p{margin:4px 0 0;color:var(--mute);font-size:14px}
.lmc-tiers{width:100%;border-collapse:collapse;font-size:14px;background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.lmc-tiers th{font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--mute);text-align:left;padding:12px;border-bottom:1px solid var(--line);font-weight:600}
.lmc-tiers td{padding:13px 12px;border-bottom:1px solid var(--line)}.lmc-tiers tr:last-child td{border-bottom:0}
.lmc-strong{font-weight:600}.lmc-tiers td:first-child{white-space:nowrap}
.lmc-dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:8px;vertical-align:middle}
.lmc-dot-0{background:#c9c9c9}.lmc-dot-1{background:#c8a85a}.lmc-dot-2{background:#9aa3ab}.lmc-dot-3{background:#0b0b0b}
.lmc-faq details{border-bottom:1px solid var(--line);padding:14px 0}.lmc-faq summary{cursor:pointer;font-weight:500;list-style:none}
.lmc-faq summary::after{content:"+";float:right;color:var(--mute)}.lmc-faq details[open] summary::after{content:"–"}
.lmc-faq p{color:var(--mute);margin:8px 0 0;font-size:14px}
@media(min-width:640px){.lmc-display{font-size:54px}.lmc-amount{font-size:64px}.lmc-card{max-width:440px;margin:0 auto}}
</style>`;

const SCRIPT = String.raw`(function(){
var root=document.getElementById('lmc');if(!root)return;
var base=location.pathname.replace(/\/+$/,'');var csrf=root.getAttribute('data-csrf');var data=null;
var tk=new URLSearchParams(location.search).get('t');function api(p){return base+p+(tk?'?t='+encodeURIComponent(tk):'')}
function $(id){return document.getElementById(id)}
function f(n){return root.querySelector('[data-f="'+n+'"]')}
function set(n,t){var e=f(n);if(e)e.textContent=t}
function egp(m){m=Number(m)||0;var a=Math.abs(m),p=Math.floor(a/100).toLocaleString('en-US'),c=a%100;return (m<0?'-':'')+'EGP '+p+(c?'.'+String(c).padStart(2,'0'):'')}
function pct(b){b=Number(b)||0;return (b%100?(b/100).toFixed(2):String(b/100))+'%'}
function date(s){try{return new Date(s).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})}catch(e){return ''}}
var LABEL={cashback_earned:'Cashback earned',cashback_reversed:'Refund reversal',redemption:'LACED Cash used',redemption_restored:'LACED Cash returned',adjustment_credit:'Adjustment',adjustment_debit:'Adjustment'};
function load(){ $('lmc-loading').hidden=false;$('lmc-error').hidden=true;$('lmc-app').hidden=true;
  fetch(api('/api/wallet'),{credentials:'same-origin',headers:{Accept:'application/json'}}).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(d){data=d;render()}).catch(function(){ $('lmc-loading').hidden=true;$('lmc-error').hidden=false })}
function render(){var d=data;$('lmc-loading').hidden=true;$('lmc-app').hidden=false;
  var name=[d.first_name,d.last_name].filter(Boolean).join(' ')||'LACED Member';
  set('name',name);set('tierTitle',(d.tier.name||'').toUpperCase()+' MEMBER');set('rate',pct(d.tier.cashback_bps));
  set('status',d.status==='suspended'?'On hold':'Active');
  set('available',egp(d.available_minor));
  if(d.expiring&&d.expiring.amount_minor>0){var xe=f('expiringLine');if(xe){xe.hidden=false;xe.textContent=egp(d.expiring.amount_minor)+' of this is a gift for your past orders — use it before '+new Date(d.expiring.expires_at).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'})+'.'}}
  set('earnedLine',d.total_earned_minor>0?'You have earned '+egp(d.total_earned_minor)+' in LACED Cash.':'You earn '+pct(d.tier.cashback_bps)+' back on every delivered order.');
  set('pending',egp(d.pending_minor));set('earned',egp(d.total_earned_minor));set('redeemed',egp(d.total_redeemed_minor));
  var min=Number(d.rules&&d.rules.min_minor)||10000,cap=Number(d.rules&&d.rules.cap_bps)||1000;
  var open=d.open_redemption;$('lmc-code').hidden=!open;$('lmc-redeem').hidden=true;set('redeemLocked','');
  if(open){set('code',open.code);set('codeInfo','Worth '+egp(open.amount_minor)+' on an order of '+egp(open.min_subtotal_minor)+' or more. Valid until '+date(open.expires_at)+'. Paste it in the discount box at checkout.')}
  else if(d.status==='suspended'){set('redeemLocked','Redemptions are paused on this membership. Please contact LACED.')}
  else if(d.available_minor>=min){$('lmc-redeem').hidden=false;var maxP=Math.floor(d.available_minor/100);
    set('redeemHint','From '+egp(min)+' up to '+egp(maxP*100)+'. LACED Cash can cover up to '+pct(cap)+' of your order and can\'t be combined with promo codes.')}
  else{set('redeemLocked','You can use LACED Cash once you have '+egp(min)+'.')}
  var n=d.next_tier;
  if(n){var start=Number(n.current_threshold_minor)||0,span=Math.max(1,n.threshold_minor-start),done=Math.min(100,Math.max(0,Math.round((d.lifetime_spend_minor-start)*100/span)));
    set('progressTitle',egp(n.remaining_minor)+' left to unlock '+n.name.toUpperCase()+'.');f('bar').style.width=done+'%';f('bar').parentNode.setAttribute('aria-valuenow',done);
    set('lifetime','Lifetime: '+egp(d.lifetime_spend_minor));set('nextThreshold',n.name+': '+egp(n.threshold_minor))}
  else{set('progressTitle','You hold our highest membership.');f('bar').style.width='100%';set('lifetime','Lifetime: '+egp(d.lifetime_spend_minor));set('nextThreshold','')}
  var b=f('benefits');b.textContent='';
  function li(a,c){var l=document.createElement('li'),x=document.createElement('span'),y=document.createElement('span');x.textContent=a;y.textContent=c;l.appendChild(x);l.appendChild(y);b.appendChild(l)}
  li('Cashback on delivered orders',pct(d.tier.cashback_bps));
  li('Free shipping',d.tier.free_shipping?'Active on your account':(d.tier.free_shipping_planned?'Launching soon':'Unlocks at Platinum'));
  li('Lifetime membership','Your tier never expires');
  if(n)li('Next: '+n.name,pct(n.cashback_bps)+' cashback');
  var tx=f('tx');tx.textContent='';var rows=d.transactions||[];f('txEmpty').hidden=rows.length>0||(d.pending_orders||[]).length>0;
  (d.pending_orders||[]).forEach(function(p){row('Pending cashback'+(p.order_name?' · '+p.order_name:''),'Credited after delivery and payment',p.pending_minor,true)});
  rows.forEach(function(t){row((LABEL[t.entry_type]||'Transaction')+(t.order_name?' · '+t.order_name:''),date(t.created_at),t.amount_minor,false)});
  function row(title,sub,amt,pending){var l=document.createElement('li'),L=document.createElement('div'),a=document.createElement('p'),s=document.createElement('p'),v=document.createElement('p');
    a.className='t';s.className='d';v.className='a'+(amt<0||pending?' neg':'');a.textContent=title;s.textContent=sub;v.textContent=(amt>0?'+':'')+egp(amt);L.appendChild(a);L.appendChild(s);l.appendChild(L);l.appendChild(v);tx.appendChild(l)}
}
var ERR={below_minimum:'The minimum is ',insufficient_balance:'That is more than your available LACED Cash.',whole_pounds_only:'Please enter a whole amount in EGP.',open_redemption_exists:'You already have an active code.',shopify_unavailable:'We could not create your code. Please try again in a moment.',account_suspended:'Redemptions are paused on this membership.',program_disabled:'LACED Cash is temporarily unavailable.',invalid_session:'Please refresh the page and try again.',rate_limited:'Too many attempts. Please wait a minute.'};
$('lmc-redeem').addEventListener('submit',function(e){e.preventDefault();var v=$('lmc-amt').value.trim();set('redeemErr','');
  if(!/^\d+$/.test(v)){set('redeemErr',ERR.whole_pounds_only);return}
  var btn=$('lmc-redeem-btn');btn.disabled=true;
  fetch(api('/api/redeem'),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount_minor:Number(v)*100,csrf:csrf,idempotency_key:(crypto.randomUUID?crypto.randomUUID():String(Date.now()))})})
  .then(function(r){return r.json()}).then(function(r){btn.disabled=false;if(r.ok){load();return}
    var m=ERR[r.error]||'Something went wrong.';if(r.error==='below_minimum')m+=egp(r.detail&&r.detail.min_minor||10000)+'.';set('redeemErr',m)})
  .catch(function(){btn.disabled=false;set('redeemErr','Something went wrong.')})});
$('lmc-copy').addEventListener('click',function(){var c=data&&data.open_redemption&&data.open_redemption.code;if(c&&navigator.clipboard)navigator.clipboard.writeText(c).then(function(){$('lmc-copy').textContent='Copied'})});
$('lmc-cancel').addEventListener('click',function(){var c=data&&data.open_redemption&&data.open_redemption.code;if(!c)return;
  fetch(api('/api/cancel'),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:c,csrf:csrf})}).then(load,load)});
$('lmc-retry').addEventListener('click',load);load();
})();`;
