import { iconSvg } from "../icon-data";

const GLYPHS = JSON.stringify({ drag: iconSvg("grip", 17), up: iconSvg("up", 17), down: iconSvg("down", 17), copy: iconSvg("copy", 17), del: iconSvg("trash", 17) });

/**
 * Runs inside the preview frame. The frame is sandboxed with no origin of its own, so it can only talk to
 * the editor through postMessage. Text is edited in place; everything else is chosen here and changed there.
 */
export const FRAME_SCRIPT = `(function(){var G=${GLYPHS};
var sel=null,line=document.createElement("div"),bar=document.createElement("div"),root=document.documentElement,at=null,drag=null,y=0,scroller;
line.style.cssText="position:absolute;left:0;right:0;height:4px;background:#1b3fa0;z-index:99;display:none;pointer-events:none";
bar.style.cssText="position:absolute;right:12px;z-index:98;display:none;gap:2px;background:#13203a;border-radius:6px;padding:3px;font:600 13px system-ui";
[["drag","Drag to move"],["up","Move up"],["down","Move down"],["copy","Duplicate"],["del","Delete"]].forEach(function(b){
var x=document.createElement("button");x.type="button";x.title=b[1];x.setAttribute("aria-label",b[1]);x.innerHTML=G[b[0]];x.dataset.act=b[0];x.style.cssText="width:32px;height:32px;border:0;border-radius:4px;background:none;color:#fff;cursor:"+(b[0]==="drag"?"grab":"pointer")+";display:grid;place-items:center;padding:0";bar.appendChild(x)});
var st=document.createElement("style");st.textContent="[data-s]{position:relative;cursor:default}[data-s]:hover{outline:2px dashed #1b3fa066;outline-offset:-2px}[data-s].on{outline:3px solid #1b3fa0;outline-offset:-3px}[data-f]{cursor:text;min-width:1.5em}[data-f]:hover{box-shadow:0 0 0 2px #f3b21b}[data-f]:focus{outline:none;box-shadow:0 0 0 3px #f3b21b}[data-empty]:not(:focus)::before{content:'Add text';opacity:.45}[data-img]{cursor:pointer;position:relative}[data-img]:hover::before{content:'Change image';position:absolute;z-index:3;top:12px;left:12px;background:#13203a;color:#fff;font:600 14px system-ui;padding:6px 10px;border-radius:5px}html{scroll-behavior:auto!important}.top{position:relative!important}";
document.head.appendChild(st);root.appendChild(line);root.appendChild(bar);
function post(m){parent.postMessage(m,"*")}
function secs(){return[].slice.call(document.querySelectorAll("[data-s]"))}
function mark(){secs().forEach(function(s){s.classList.toggle("on",s.dataset.s===sel)});var s=sel&&document.querySelector('[data-s="'+sel+'"]');if(!s){bar.style.display="none";return}var r=s.getBoundingClientRect();bar.style.display="flex";bar.style.top=(r.top+scrollY+10)+"px"}
function indexAt(y){var l=secs(),i=0;for(;i<l.length;i++){var r=l[i].getBoundingClientRect();if(y<r.top+r.height/2)break}var ref=l[i]?l[i].getBoundingClientRect().top:l.length?l[l.length-1].getBoundingClientRect().bottom:0;line.style.display="block";line.style.top=(ref+scrollY-2)+"px";if(y<60)scrollBy(0,-14);if(y>innerHeight-60)scrollBy(0,14);return i}
document.addEventListener("click",function(e){
var b=e.target.closest("[data-act]");if(b){if(b.dataset.act!=="drag")post({t:"act",act:b.dataset.act,id:sel});return}
var link=e.target.closest("a,button,summary,label");if(link)e.preventDefault();
var s=e.target.closest("[data-s]");if(!s){sel=null;mark();post({t:"select",id:null});return}
if(sel!==s.dataset.s){sel=s.dataset.s;mark();post({t:"select",id:sel})}
var im=e.target.closest("[data-img]"),f=e.target.closest("[data-f]");
if(f){if(f.contentEditable!=="plaintext-only"){try{f.contentEditable="plaintext-only"}catch(x){f.contentEditable="true"}f.focus()}}else if(im)post({t:"image",id:sel,path:im.dataset.img})
},true);
document.addEventListener("submit",function(e){e.preventDefault()},true);
var timer;function send(f){clearTimeout(timer);var s=f.closest("[data-s]");if(s)post({t:"text",id:s.dataset.s,path:f.dataset.f,value:f.innerText.replace(/\\n$/,"")})}
document.addEventListener("input",function(e){var f=e.target.closest("[data-f]");if(!f)return;f.toggleAttribute("data-empty",!f.innerText.trim());clearTimeout(timer);timer=setTimeout(function(){send(f)},250);mark()});
document.addEventListener("focusout",function(e){var f=e.target.closest&&e.target.closest("[data-f]");if(f&&f.isContentEditable){send(f);f.contentEditable="false"}});
document.addEventListener("keydown",function(e){var f=e.target.closest&&e.target.closest("[data-f]");
if(f&&f.isContentEditable){if(e.key==="Escape"||(e.key==="Enter"&&!f.classList.contains("prose"))){e.preventDefault();f.blur()}return}
if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="z"){e.preventDefault();post({t:e.shiftKey?"redo":"undo"})}
if((e.key==="Delete"||e.key==="Backspace")&&sel)post({t:"act",act:"del",id:sel})});
bar.addEventListener("pointerdown",function(e){if(!e.target.closest('[data-act="drag"]'))return;e.preventDefault();drag=sel;y=e.clientY;bar.setPointerCapture(e.pointerId);scroller=setInterval(function(){if(y<60||y>innerHeight-60)at=indexAt(y)},24)});
bar.addEventListener("pointermove",function(e){if(drag){y=e.clientY;at=indexAt(y)}});
function end(){clearInterval(scroller);if(drag&&at!==null)post({t:"move",id:drag,index:at});drag=null;at=null;line.style.display="none"}
bar.addEventListener("pointerup",end);bar.addEventListener("pointercancel",function(){at=null;end()});
addEventListener("resize",mark);document.fonts&&document.fonts.ready.then(mark);
addEventListener("message",function(e){if(e.source!==parent)return;var m=e.data;
if(m.t==="body"){var y=scrollY;document.body.innerHTML=m.html;if(m.css!==undefined)document.head.querySelector("style").textContent=m.css;if(m.top)scrollTo(0,0);else scrollTo(0,y);mark()}
if(m.t==="select"){sel=m.id;mark();var s=sel&&document.querySelector('[data-s="'+sel+'"]');if(s&&m.scroll)s.scrollIntoView({block:"center"})}
if(m.t==="over")at=indexAt(m.y);
if(m.t==="drop"){line.style.display="none";post({t:"add",type:m.type,index:at===null?secs().length:at});at=null}
if(m.t==="leave"){line.style.display="none";at=null}});
post({t:"ready"})})();`;
