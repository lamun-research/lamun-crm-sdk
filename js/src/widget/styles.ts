// Lives inside the shadow root: nothing here leaks to the host page and page CSS
// cannot reach in (except inherited properties, which :host resets).
export const CSS = `
:host{all:initial;--c:#0f766e;--fg:#fff;--cb:var(--c);--cf:var(--fg);--ab:#fff;--af:#111827;--abd:#e5e7eb;position:fixed;z-index:2147483000;bottom:20px;right:20px;
font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111827;color-scheme:light}
:host([hidden]){display:none!important}
:host([data-pos=left]){right:auto;left:20px}
*{box-sizing:border-box}
[hidden]{display:none!important}
button,textarea,input{font:inherit;color:inherit}
button{cursor:pointer}
:focus-visible{outline:2px solid var(--c);outline-offset:2px}
svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.dock{display:flex;align-items:center;gap:10px}
:host([data-pos=left]) .dock{flex-direction:row-reverse}
.label{max-width:calc(100vw - 106px);padding:9px 16px;border:0;border-radius:20px;background:var(--c);color:var(--fg);
font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 4px 14px rgba(0,0,0,.18)}
:host([data-open]) .label{display:none}
.launcher{flex:none;position:relative;padding:0;overflow:visible;width:56px;height:56px;border:0;border-radius:50%;background:var(--c);color:var(--fg);
display:grid;place-items:center;box-shadow:0 6px 20px rgba(0,0,0,.2);transition:transform .15s}
.launcher:hover{transform:scale(1.05)}
.launcher svg{width:26px;height:26px}
.logo{flex:none;width:32px;height:32px;border-radius:8px;object-fit:cover;background:#fff}
.launcher .logo{position:absolute;inset:0;width:100%;height:100%;border-radius:50%}
.badge{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;
background:#dc2626;color:#fff;font-size:12px;font-weight:600;line-height:20px;text-align:center}
.panel{position:absolute;bottom:72px;right:0;width:370px;height:min(600px,calc(100vh - 110px));display:flex;
flex-direction:column;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.25);
animation:in .18s ease-out}
:host([data-pos=left]) .panel{right:auto;left:0}
@keyframes in{from{opacity:0;transform:translateY(8px)}}
.head{display:flex;align-items:flex-start;gap:8px;padding:16px;background:var(--c);color:var(--fg)}
.head>div{flex:1;min-width:0}
.head h2{margin:0;font-size:16px;font-weight:600}
.head p{margin:2px 0 0;opacity:.9;font-size:13px}
.status{display:flex;align-items:center;gap:6px}
.sdot{width:8px;height:8px;border-radius:50%;background:#9ca3af;flex:none}
.sdot.on{background:#22c55e}
.icon{flex:none;width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:inherit;display:grid;place-items:center}
.icon:hover{background:rgba(255,255,255,.18)}
.body{flex:1;display:flex;flex-direction:column;min-height:0;background:#f9fafb}
.list{flex:1;overflow:auto;margin:0;padding:8px;list-style:none}
.list button{width:100%;display:flex;gap:8px;align-items:center;text-align:left;padding:12px;border:0;border-radius:10px;background:#fff;margin-bottom:6px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.list button:hover{background:#f3f4f6}
.list .pv{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.list .unread .pv{font-weight:600}
.meta{font-size:12px;color:#6b7280}
.dot{width:8px;height:8px;border-radius:50%;background:var(--c);flex:none}
.tag{font-size:11px;padding:1px 6px;border-radius:6px;background:#e5e7eb;color:#374151}
.note{padding:16px;color:#6b7280;text-align:center}
.primary{margin:12px;padding:10px 14px;border:0;border-radius:10px;background:var(--c);color:var(--fg);font-weight:600}
.log{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px}
.msg{max-width:82%;display:flex;flex-direction:column;align-items:flex-start}
.msg.me{align-self:flex-end;align-items:flex-end}
.who{font-size:12px;color:#6b7280;margin:0 4px 2px}
.bubble{padding:8px 12px;border-radius:14px;background:var(--ab);color:var(--af);border:1px solid var(--abd);white-space:pre-wrap;overflow-wrap:anywhere}
.me .bubble{background:var(--cb);color:var(--cf);border-color:var(--cb)}
.sys{align-self:center;max-width:90%;text-align:center}
.sys .bubble{background:#f3f4f6;color:#374151;border-color:#e5e7eb;font-size:13px}
.me.failed .bubble{opacity:.6}
.bubble a{color:inherit;text-decoration:underline}
.msg .meta{margin:2px 4px 0}
.link{border:0;background:none;padding:0;color:var(--c);text-decoration:underline;font-size:12px}
.qr{display:flex;flex-wrap:wrap;gap:6px;max-width:92%}
.qr button{border:1px solid var(--c);background:#fff;color:var(--c);border-radius:999px;padding:6px 12px;font:inherit;font-size:13px;line-height:1.3;text-align:left;cursor:pointer}
.qr button:hover,.qr button:focus-visible{background:var(--c);color:var(--fg)}
.qr b{font-weight:600;margin-right:4px}
.card{align-self:stretch;margin:2px 0;padding:12px;border-radius:12px;background:#fff;border:1px solid #e5e7eb;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.card p{margin:0 0 6px}
.card label{display:block;margin:8px 0 4px;font-size:12px;font-weight:600;color:#374151}
.card input[type=text],.card input[type=email]{display:block;width:100%;padding:8px 10px;border:1px solid #d1d5db;border-radius:8px;background:#fff;outline:0}
.card input:focus{border-color:var(--c)}
.card input[aria-invalid=true]{border-color:#b91c1c}
.card .check{display:flex;gap:8px;align-items:flex-start;font-weight:400;font-size:13px;color:#111827;cursor:pointer}
.card .check input{flex:none;width:16px;height:16px;margin:2px 0 0;accent-color:var(--c)}
.card .row{display:flex;gap:8px;margin-top:10px}
.card button{flex:1;border-radius:8px;padding:8px 12px;font-weight:600}
.card button[type=submit]{border:0;background:var(--c);color:var(--fg)}
.card .skip{border:1px solid #d1d5db;background:#fff;color:#374151}
.card button[disabled]{opacity:.6;cursor:default}
.err{color:#b91c1c;font-size:12px;margin:6px 0 0}
.pre{margin:0 12px 12px;padding:12px;border-radius:10px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.08)}
.pre p{margin:0 0 4px}
.pre label{display:block;margin:10px 0 4px;font-size:12px;font-weight:600;color:#374151}
.pre label span{font-weight:400;color:#6b7280}
.pre input{display:block;width:100%;padding:8px 10px;border:1px solid #d1d5db;border-radius:8px;background:#fff;outline:0}
.pre input:focus{border-color:var(--c)}
.pre input[aria-invalid=true]{border-color:#b91c1c}
.pre button[type=submit]{display:block;width:100%;margin-top:12px;border:0;border-radius:8px;padding:10px 12px;background:var(--c);color:var(--fg);font-weight:600}
.pre button[disabled]{opacity:.6;cursor:default}
.composer{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px;padding:10px 12px;border-top:1px solid #e5e7eb;background:#fff}
.composer .clip{flex:none;width:32px;height:40px;border:0;border-radius:10px;background:transparent;color:#6b7280;display:grid;place-items:center}
.composer .clip:hover{color:var(--c);background:#f3f4f6}
.composer [aria-disabled=true]{opacity:.55}
.ups{flex-basis:100%;display:flex;flex-wrap:wrap;gap:6px;max-height:96px;overflow:auto}
.chip{position:relative;display:flex;align-items:center;gap:6px;max-width:100%;padding:4px 4px 4px 10px;border:1px solid #e5e7eb;border-radius:8px;background:#f9fafb;font-size:12px}
.chip .fn{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chip.bad{border-color:#fca5a5;background:#fef2f2}
.chip .ce{color:#b91c1c}
.chip .prog{width:48px;height:4px;border-radius:2px;background:#e5e7eb;overflow:hidden}
.chip .bar{display:block;height:100%;background:var(--c);transition:width .2s}
.chip .x{width:22px;height:22px;border:0;border-radius:6px;background:transparent;display:grid;place-items:center;color:#6b7280}
.chip .x svg{width:14px;height:14px}
.aerr{flex-basis:100%;margin:0}
.am{display:flex;flex-direction:column;gap:4px;margin-top:4px;max-width:100%}
.me .am{align-items:flex-end}
.thumb{padding:0;border:0;border-radius:12px;overflow:hidden;background:#e5e7eb;display:block;max-width:100%}
.thumb img{display:block;max-width:240px;max-height:240px;width:auto;height:auto;object-fit:cover}
.vid{display:block;max-width:100%;width:260px;max-height:260px;border-radius:12px;background:#000}
.file{display:flex;align-items:center;gap:8px;max-width:260px;padding:8px 10px;border:1px solid #e5e7eb;border-radius:10px;background:#fff;color:#111827;text-decoration:none}
a.file:hover{border-color:var(--c)}
.file svg{flex:none;color:var(--c)}
.file .fn{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.file .fs{flex:none;font-size:12px;color:#6b7280}
.drop{position:absolute;inset:8px;z-index:5;display:grid;place-items:center;padding:16px;border:2px dashed var(--c);border-radius:12px;background:rgba(255,255,255,.92);color:var(--c);font-weight:600;text-align:center;pointer-events:none}
.lb{position:absolute;inset:0;z-index:6;display:grid;place-items:center;padding:16px;background:rgba(17,24,39,.88);cursor:zoom-out}
.lb img{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px}
.lb .icon{position:absolute;top:10px;right:10px;color:#fff;background:rgba(0,0,0,.4)}
.composer textarea{flex:1;resize:none;max-height:120px;min-height:40px;padding:9px 12px;border:1px solid #d1d5db;border-radius:12px;background:#fff;outline:0}
.composer textarea:focus{border-color:var(--c)}
.composer .icon{width:40px;height:40px;border-radius:12px;background:var(--c);color:var(--fg)}
.composer .icon:hover{background:var(--c);filter:brightness(1.1)}
@media (max-width:480px){
:host{bottom:16px;right:16px}
:host([data-pos=left]){left:16px}
.panel{position:fixed;inset:0;width:auto;height:auto;border-radius:0}
:host([data-open]) .launcher{display:none}
}
:host([data-mode=page]) .panel{position:fixed;inset:0;width:auto;height:auto;border-radius:0;box-shadow:none;animation:none}
:host([data-mode=page]) .dock{display:none}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;
