/**
 * The one script a kit page carries (round seven, part K, slice 3), after its parts. The page's rule lets it run
 * by its hash and nothing else, so the page still reaches nothing. It may:
 * - sort a table by a column: a press on the heading, a second press turns it; empty cells stay last;
 * - filter a table's rows or a board's items with the field above them;
 * - switch tabs, one panel open, by press or by arrow keys;
 * - move the line of a picture compare;
 * - copy a code block, and open a picture large: both by asking the frame (`tc/copy`, `tc/open-picture`), which
 *   does it only when he pressed. A page opened alone copies by itself.
 * Nothing moves: a sort, a filter and a tab are instant. A fold is a `details` and needs no script.
 * Under 4 KB (runtime.test.ts). Written in plain old script, so the oldest web view on the phone runs it.
 */
import { HTML_RENDER_COPY_METHOD, HTML_RENDER_PICTURE_METHOD } from '../htmlRender'

export const KIT_SCRIPT = `(function(){var d=document,F=parent!==window,n=0,W={},A=function(l,f){[].forEach.call(l,f)};
if(F)d.documentElement.classList.add("k-framed");
function post(m,p,c){var i="tc-kit-"+(++n);if(c)W[i]=c;parent.postMessage({jsonrpc:"2.0",id:i,method:m,params:p},"*")}
addEventListener("message",function(e){var m=e.data;if(e.source===parent&&m&&m.jsonrpc==="2.0"&&W[m.id]){W[m.id](!m.error);delete W[m.id]}});
A(d.querySelectorAll(".k-pics img"),function(i){if(F){i.tabIndex=0;i.setAttribute("role","button")}});
function sort(b){var h=b.parentNode,r=h.parentNode,c=[].indexOf.call(r.children,h),t=h.closest("table").tBodies[0],s=h.getAttribute("aria-sort")==="ascending"?-1:1,o=[].slice.call(t.rows);
A(r.children,function(x){x.removeAttribute("aria-sort")});h.setAttribute("aria-sort",s>0?"ascending":"descending");
o.sort(function(a,z){var x=a.cells[c],y=z.cells[c],p=x.textContent.trim(),q=y.textContent.trim(),u=x.dataset.v,v=y.dataset.v;if(!p||!q)return !p-!q;return s*(u!=null&&v!=null?u-v:p.localeCompare(q,void 0,{numeric:true}))});
A(o,function(x){t.appendChild(x)})}
function filter(f){var p=f.closest("[data-part]"),q=f.value.trim().toLowerCase(),k=0;
A(p.querySelectorAll("tbody tr,.k-board li"),function(x){var y=!q||x.textContent.toLowerCase().indexOf(q)>=0;x.hidden=!y;if(y)k++});
A(p.querySelectorAll(".k-board section"),function(s){s.querySelector(".k-count").textContent=s.querySelectorAll("li:not([hidden])").length});
p.querySelector(".k-none").hidden=k>0||!q}
function tab(b,f){A(b.parentNode.children,function(x){var y=x===b;x.setAttribute("aria-selected",y);x.tabIndex=y?0:-1;d.getElementById(x.getAttribute("aria-controls")).hidden=!y});if(f)b.focus()}
function copy(b){var t=b.parentNode.querySelector("pre").textContent,y=function(){b.classList.add("k-copied");setTimeout(function(){b.classList.remove("k-copied")},1200)};
if(F)post(${JSON.stringify(HTML_RENDER_COPY_METHOD)},{text:t},function(o){if(o)y()});else if(navigator.clipboard)navigator.clipboard.writeText(t).then(y)}
function open(i){var l=[].slice.call(i.closest(".k-pics").querySelectorAll("img")),r=i.getBoundingClientRect();
post(${JSON.stringify(HTML_RENDER_PICTURE_METHOD)},{pictures:l.map(function(x){return{src:x.src,name:x.alt}}),index:l.indexOf(i),rect:{x:r.left,y:r.top,width:r.width,height:r.height}})}
d.addEventListener("click",function(e){var t=e.target,b;if(!t.closest)return;
if(b=t.closest(".k-sort th button"))sort(b);else if(b=t.closest(".k-copy"))copy(b);else if(b=t.closest('[role="tab"]'))tab(b);else if(F&&(b=t.closest(".k-pics img")))open(b)});
d.addEventListener("input",function(e){var t=e.target;if(!t.closest)return;if(t.closest(".k-filter"))filter(t);else if(t.closest(".k-stage"))t.parentNode.style.setProperty("--at",t.value+"%")});
d.addEventListener("keydown",function(e){var t=e.target,k=e.key,l,i;if(!t.closest)return;
if(t.getAttribute("role")==="tab"){l=[].slice.call(t.parentNode.children);i=l.indexOf(t);
i=k==="ArrowRight"?(i+1)%l.length:k==="ArrowLeft"?(i+l.length-1)%l.length:k==="Home"?0:k==="End"?l.length-1:-1;
if(i>=0){e.preventDefault();tab(l[i],1)}}else if(F&&(k==="Enter"||k===" ")&&t.closest(".k-pics img")){e.preventDefault();open(t)}})})();`

/** The script's hash, as the page's rule names it. Held equal to the script by runtime.test.ts, which prints the
 *  right value when the script changes. */
export const KIT_SCRIPT_HASH = 'sha256-IZN0Vxr8NC2Kb7DQCM86rI1xNgMFIVIA72kOSc6+iKM='
