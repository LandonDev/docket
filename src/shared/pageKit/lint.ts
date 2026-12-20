/**
 * The check of a free page (round seven, part K): it reports what is off and never refuses a page. The host
 * runs it in the hidden preview window (src/main/htmlPreview.ts), which already loads the page at each width,
 * so it reads what is drawn (computed styles), not what is written.
 *
 * Two halves. `LINT_SCRIPT` runs in the page and gathers facts (plain JavaScript in a string, so no bundler
 * can rename what it reaches); `pageFindings` turns the facts into one line each, the words the thread reads.
 */

/** What the check reads in one pass, at one width and in one theme. */
export interface PageFacts {
  /** `<html data-kit="off">`, a mock of a screen, or a kit page (`data-kit="1"`): checked for width and reach only. */
  readonly mock: boolean
  /** The root's widths, and the outermost element that runs past the frame. */
  readonly width?: { readonly client: number; readonly scroll: number; readonly el?: string }
  /** Each font size text is drawn at: `[px, how many elements, the first]`. */
  readonly sizes?: ReadonlyArray<readonly [number, number, string]>
  /** Font families that are neither the page's sans nor its mono: `[family, the first element]`. */
  readonly fonts?: ReadonlyArray<readonly [string, string]>
  /** Colours written as values in the page's own CSS: how many, and the first few `[value, where]`. */
  readonly colours?: { readonly count: number; readonly examples: ReadonlyArray<readonly [string, string]> }
  /** Text under 4.5:1 (3:1 when large) on its ground: how many, the worst few `[ratio, element]`. */
  readonly contrast?: { readonly count: number; readonly examples: ReadonlyArray<readonly [number, string]> }
  /** Boxes (a fill or an edge all round) inside a box: how many, the first few `[outer, inner]`. */
  readonly boxes?: { readonly count: number; readonly examples: ReadonlyArray<readonly [string, string]> }
  /** Glows, shadows, gradients and colour bars down a side: `[kind, how many, the first]`. */
  readonly effects?: ReadonlyArray<readonly [EffectKind, number, string]>
  /** What wears a background of its own on the page itself (html or body), if anything. */
  readonly background?: string
}

export type EffectKind = 'glow' | 'shadow' | 'gradient' | 'bar'

/** The sizes a page may use (docs/DESIGN.md's type scale, as the free page's guide says). */
export const PAGE_SIZES = [12, 13, 14, 15, 16] as const
const MOST_SIZES = 5
const MAX_LINES = 12

/** The facts of one page, gathered at the widths and themes the host checks. */
export interface PageCheck {
  /** The full read, in the theme the page was drawn in. */
  readonly main?: PageFacts
  /** The contrast read again in the other theme. */
  readonly other?: { readonly appearance: 'dark' | 'light'; readonly facts: PageFacts }
  readonly appearance?: 'dark' | 'light'
  /** The width read at 320px. */
  readonly narrow?: PageFacts
  /** The hosts the page asked for while it loaded. */
  readonly reach?: readonly string[]
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const examples = (list: ReadonlyArray<string>) => list.slice(0, 3).join('; ')

/** One line per thing that is off, most important first; none for a page that is fine. */
export function pageFindings(check: PageCheck): string[] {
  const lines: string[] = []
  const narrow = check.narrow?.width
  if (narrow && narrow.scroll > narrow.client + 1)
    lines.push(`wider than the frame at ${narrow.client}px: ${narrow.scroll}px${narrow.el ? ` (${narrow.el})` : ''}`)
  const main = check.main
  if (main && !main.mock) {
    const sizes = main.sizes ?? []
    const off = sizes.filter(([px]) => !PAGE_SIZES.includes(px as (typeof PAGE_SIZES)[number]))
    const tiny = off.filter(([px]) => px < 11)
    if (tiny.length) lines.push(`text under 11px: ${examples(tiny.map(([px, , el]) => `${px}px ${el}`))}`)
    const offScale = off.filter(([px]) => px >= 11)
    if (offScale.length)
      lines.push(`sizes off the scale (${PAGE_SIZES.join(', ')}px): ${examples(offScale.map(([px, , el]) => `${px}px ${el}`))}`)
    if (sizes.length > MOST_SIZES) lines.push(`${sizes.length} text sizes on one page; keep to ${MOST_SIZES} or fewer`)
    const contrast = (facts: PageFacts | undefined, theme: string | undefined) => {
      if (!facts?.contrast?.count) return
      lines.push(
        `low contrast in ${theme ?? 'this theme'}: ${plural(facts.contrast.count, 'place')}, ${examples(facts.contrast.examples.map(([ratio, el]) => `${ratio.toFixed(1)}:1 ${el}`))}`
      )
    }
    contrast(main, check.appearance)
    contrast(check.other?.facts, check.other?.appearance)
    if (main.colours?.count)
      lines.push(
        `colours written as values, not the theme's variables: ${plural(main.colours.count, 'place')}, ${examples(main.colours.examples.map(([value, where]) => `${value} in ${where}`))}`
      )
    if (main.boxes?.count)
      lines.push(`a box inside a box: ${plural(main.boxes.count, 'place')}, ${examples(main.boxes.examples.map(([outer, inner]) => `${inner} in ${outer}`))}`)
    const words: Record<EffectKind, string> = { glow: 'a glow', shadow: 'a shadow', gradient: 'a gradient', bar: 'a colour bar down a side' }
    for (const [kind, count, el] of main.effects ?? []) lines.push(`${words[kind]}: ${plural(count, 'place')}, ${el}`)
    if (main.fonts?.length) lines.push(`a font of its own: ${examples(main.fonts.map(([family, el]) => `${family} on ${el}`))}`)
    if (main.background) lines.push(`a background on the page itself (${main.background}); the page sits on the thread's own`)
  }
  if (check.reach?.length) lines.push(`it reaches the web: ${[...new Set(check.reach)].slice(0, 5).join(', ')}`)
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `and ${lines.length - MAX_LINES} more`] : lines
}

/**
 * Gathers `PageFacts` in the page. Called as `LINT_SCRIPT + '("full")'`, `'("contrast")'` or `'("width")'`. It
 * reads and never writes, but for one off-page canvas it makes to read colours.
 */
export const LINT_SCRIPT = String.raw`(function(mode){
var root=document.documentElement,body=document.body||root,out={mock:root.hasAttribute("data-kit")};
function name(el){if(!el||!el.tagName)return "";var n=el.tagName.toLowerCase();if(el.id)n+="#"+el.id;else if(typeof el.className==="string"&&el.className.trim())n+="."+el.className.trim().split(/\s+/).slice(0,2).join(".");var t=(el.textContent||"").replace(/\s+/g," ").trim();if(t)n+=' "'+(t.length>28?t.slice(0,26)+"…":t)+'"';return n;}
function inSvg(el){return !!(el.closest&&el.closest("svg"));}
function shown(el,s){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"&&parseFloat(s.opacity)>0;}
var cw=root.clientWidth;
if(mode==="width"){var w={client:cw,scroll:root.scrollWidth};if(w.scroll>cw+1){var all=body.querySelectorAll("*");for(var i=0;i<all.length;i++){var el=all[i],r=el.getBoundingClientRect();if(r.right<=cw+1)continue;var p=el.parentElement;if(p&&p!==body&&p.getBoundingClientRect().right>cw+1)continue;var clip=false;for(var a=p;a&&a!==body&&a!==root;a=a.parentElement){if(getComputedStyle(a).overflowX!=="visible"){clip=true;break;}}if(clip)continue;w.el=name(el);break;}}out.width=w;return out;}
var cv=document.createElement("canvas");cv.width=cv.height=1;var cx=cv.getContext("2d",{willReadFrequently:true}),cache={};
function rgba(c){if(cache[c])return cache[c];cx.clearRect(0,0,1,1);cx.fillStyle="rgba(0,0,0,0)";cx.fillStyle=c;cx.fillRect(0,0,1,1);var d=cx.getImageData(0,0,1,1).data;return cache[c]=[d[0],d[1],d[2],d[3]/255];}
function over(t,b){var a=t[3];return [t[0]*a+b[0]*(1-a),t[1]*a+b[1]*(1-a),t[2]*a+b[2]*(1-a),1];}
function lum(c){var v=[c[0],c[1],c[2]].map(function(x){x/=255;return x<=0.04045?x/12.92:Math.pow((x+0.055)/1.055,2.4);});return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2];}
var probe=document.createElement("i");probe.style.cssText="position:absolute;visibility:hidden;background:var(--background);font-family:var(--font-sans)";root.appendChild(probe);var ps=getComputedStyle(probe),pageBg=rgba(ps.backgroundColor);if(pageBg[3]<1)pageBg=over(pageBg,[0,0,0,1]);
function ground(el){var layers=[];for(var a=el;a;a=a.parentElement){var s=getComputedStyle(a);if(s.backgroundImage&&s.backgroundImage!=="none")return null;var c=rgba(s.backgroundColor);if(c[3]>0){layers.push(c);if(c[3]>=1)break;}}var g=pageBg;for(var i=layers.length-1;i>=0;i--)g=over(layers[i],g);return g;}
var texts=[],seen=new Set(),tw=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);for(var n=tw.nextNode();n&&texts.length<800;n=tw.nextNode()){var pe=n.parentElement;if(!pe||seen.has(pe)||!/\S/.test(n.nodeValue))continue;var tag=pe.tagName;if(tag==="SCRIPT"||tag==="STYLE"||tag==="NOSCRIPT"||tag==="TITLE")continue;seen.add(pe);texts.push(pe);}
var bad=[];texts.forEach(function(el){if(inSvg(el))return;var s=getComputedStyle(el);if(!shown(el,s))return;var g=ground(el);if(!g)return;var f=over(rgba(s.color),g),l1=lum(f),l2=lum(g),ratio=(Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05),px=parseFloat(s.fontSize),large=px>=24||(px>=18.6&&parseInt(s.fontWeight,10)>=700);if(ratio<(large?3:4.5))bad.push([Math.round(ratio*10)/10,name(el)]);});
bad.sort(function(a,b){return a[0]-b[0];});out.contrast={count:bad.length,examples:bad.slice(0,3)};
root.removeChild(probe);
if(mode==="contrast"||out.mock)return out;
var sizes={},fonts={},norm=function(f){return f.toLowerCase().replace(/["'\s]/g,"").replace(/blinkmacsystemfont/g,"system-ui");},sans=norm(getComputedStyle(root).getPropertyValue("--font-sans")),mono=norm(getComputedStyle(root).getPropertyValue("--font-mono"));
texts.forEach(function(el){var s=getComputedStyle(el);if(!shown(el,s))return;var px=Math.round(parseFloat(s.fontSize)*100)/100;if(!sizes[px])sizes[px]=[px,0,name(el)];sizes[px][1]++;var f=norm(s.fontFamily);if(f&&f!==sans&&f!==mono&&!fonts[f]&&!inSvg(el))fonts[f]=[s.fontFamily.split(",")[0].trim(),name(el)];});
out.sizes=Object.keys(sizes).map(function(k){return sizes[k];});out.fonts=Object.keys(fonts).map(function(k){return fonts[k];});
var COLOUR=/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(|\b(?:white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|navy|teal|silver|gold|maroon|olive|lime|aqua|fuchsia|brown|beige|ivory|crimson|coral|salmon|tomato|indigo|violet|cyan|magenta)\b/i,PROPS=/^(?:--|color$|background|border|outline|box-shadow|text-shadow|fill$|stroke$|caret-color$|accent-color$|text-decoration|column-rule)/;
var colours={count:0,examples:[]};function scan(style,where){for(var i=0;i<style.length;i++){var p=style[i];if(!PROPS.test(p))continue;var v=style.getPropertyValue(p).replace(/var\(\s*--[\w-]+\s*,[^)]*\)/g,"");var m=COLOUR.exec(v);if(m){colours.count++;if(colours.examples.length<3)colours.examples.push([v.trim().slice(0,40),where]);}}}
function walk(rules){for(var i=0;i<rules.length;i++){var r=rules[i];if(r.style&&r.selectorText!==undefined)scan(r.style,r.selectorText.slice(0,40));if(r.cssRules)walk(r.cssRules);}}
for(var si=0;si<document.styleSheets.length;si++){var sh=document.styleSheets[si],node=sh.ownerNode;if(node&&(/^tc-/.test(node.id||"")||inSvg(node)))continue;try{walk(sh.cssRules);}catch(e){}}
document.querySelectorAll("[style]").forEach(function(el){if(!inSvg(el))scan(el.style,name(el).split(" ")[0]);});out.colours=colours;
var SKIP=/^(?:BUTTON|INPUT|SELECT|TEXTAREA|OPTION|IMG|VIDEO|CANVAS|SVG|IFRAME|HTML|BODY|TR|TD|TH|THEAD|TBODY|TFOOT)$/,boxes={count:0,examples:[]},fx={};
function isBox(el,s){if(SKIP.test(el.tagName.toUpperCase())||inSvg(el)||/^(?:inline|contents|none)$/.test(s.display))return false;var r=el.getBoundingClientRect();if(r.width<48||r.height<32)return false;if(rgba(s.backgroundColor)[3]>0)return true;return ["Top","Right","Bottom","Left"].every(function(d){return parseFloat(s["border"+d+"Width"])>=1&&s["border"+d+"Style"]!=="none"&&rgba(s["border"+d+"Color"])[3]>0;});}
var els=body.querySelectorAll("*"),boxed=new Map();for(var ei=0;ei<els.length&&ei<4000;ei++){var el=els[ei],s=getComputedStyle(el);if(inSvg(el))continue;
if(isBox(el,s)){boxed.set(el,true);for(var a=el.parentElement;a&&a!==body;a=a.parentElement){if(boxed.get(a)){boxes.count++;if(boxes.examples.length<3)boxes.examples.push([name(a).split(" ")[0],name(el).split(" ")[0]]);break;}}}
function mark(k){if(!fx[k])fx[k]=[k,0,name(el)];fx[k][1]++;}
if(s.boxShadow&&s.boxShadow!=="none"&&!(el.tagName==="PRE"))mark(/(^|\)\s|,\s*)0px 0px [1-9]|\) 0px 0px [1-9]/.test(s.boxShadow)?"glow":"shadow");
if(s.textShadow&&s.textShadow!=="none")mark("glow");
if(/gradient\(/.test(s.backgroundImage))mark("gradient");
if(el.tagName!=="BLOCKQUOTE")["Left","Right"].forEach(function(d){var o=d==="Left"?"Right":"Left";if(parseFloat(s["border"+d+"Width"])>=2&&s["border"+d+"Style"]!=="none"&&parseFloat(s["border"+o+"Width"])===0&&parseFloat(s.borderTopWidth)===0&&parseFloat(s.borderBottomWidth)===0)mark("bar");});}
out.boxes=boxes;out.effects=Object.keys(fx).map(function(k){return fx[k];});
var hb=rgba(getComputedStyle(root).backgroundColor),bb=rgba(getComputedStyle(document.body||root).backgroundColor),pb=pageBg;
var differs=function(c){return Math.abs(c[0]-pb[0])+Math.abs(c[1]-pb[1])+Math.abs(c[2]-pb[2])>6;};
if(hb[3]>0&&differs(hb))out.background="html";else if(document.body&&bb[3]>0&&differs(over(bb,pb)))out.background="body";
return out;})`
