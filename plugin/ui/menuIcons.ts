// Локальная выборка Box UI · Solar, 480 Design, CC BY 4.0.
// https://www.figma.com/community/file/1166831539721848736
// https://creativecommons.org/licenses/by/4.0/
import type { Item } from '../../shared/commands'

const paths: Partial<Record<Item, string>> = {
  frame:
    '<path d="M7.5 4C7.22386 4 7 4.22386 7 4.5V7H4.5C4.22386 7 4 7.22386 4 7.5C4 7.77614 4.22386 8 4.5 8H7V16H4.5C4.22386 16 4 16.2239 4 16.5C4 16.7761 4.22386 17 4.5 17H7V19.5C7 19.7761 7.22386 20 7.5 20C7.77614 20 8 19.7761 8 19.5V17H16V19.5C16 19.7761 16.2239 20 16.5 20C16.7761 20 17 19.7761 17 19.5V17H19.5C19.7761 17 20 16.7761 20 16.5C20 16.2239 19.7761 16 19.5 16H17V8H19.5C19.7761 8 20 7.77614 20 7.5C20 7.22386 19.7761 7 19.5 7H17V4.5C17 4.22386 16.7761 4 16.5 4C16.2239 4 16 4.22386 16 4.5V7H8V4.5C8 4.22386 7.77614 4 7.5 4ZM16 8H8V16H16V8Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  rect: '<path d="M18 5H6C5.44772 5 5 5.44772 5 6V18C5 18.5523 5.44772 19 6 19H18C18.5523 19 19 18.5523 19 18V6C19 5.44772 18.5523 5 18 5ZM6 4C4.89543 4 4 4.89543 4 6V18C4 19.1046 4.89543 20 6 20H18C19.1046 20 20 19.1046 20 18V6C20 4.89543 19.1046 4 18 4H6Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  ellipse:
    '<path d="M12 20C16.4183 20 20 16.4183 20 12C20 7.58172 16.4183 4 12 4C7.58172 4 4 7.58172 4 12C4 16.4183 7.58172 20 12 20ZM12 21C16.9706 21 21 16.9706 21 12C21 7.02944 16.9706 3 12 3C7.02944 3 3 7.02944 3 12C3 16.9706 7.02944 21 12 21Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  triangle:
    '<path d="M11.9999 4.5L4.20562 18H19.7941L11.9999 4.5ZM12.6494 3.625C12.3607 3.125 11.639 3.125 11.3504 3.625L3.12309 17.875C2.83441 18.375 3.19526 19 3.77261 19H20.2271C20.8045 19 21.1653 18.375 20.8767 17.875L12.6494 3.625Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  star: '<path d="M14.2795 9.99983L14.0516 9.31606L12.0003 3.16211L9.949 9.31606L9.72108 9.99983H9.00032L3.16108 9.99984L7.99191 13.3966L8.6 13.8242L8.3658 14.5297L6.43715 20.3394L11.4089 16.6935L12.0003 16.2598L12.5916 16.6935L17.5634 20.3394L15.6348 14.5297L15.4006 13.8242L16.0087 13.3966L20.8395 9.99983H14.2795ZM9.00032 8.99983H3.16108C2.18444 8.99983 1.78698 10.2561 2.58589 10.8179L7.41673 14.2146L5.48808 20.0244C5.18114 20.949 6.24289 21.722 7.02851 21.1458L12.0003 17.4999L16.9721 21.1458C17.7577 21.722 18.8194 20.949 18.5125 20.0244L16.5839 14.2146L21.4147 10.8179C22.2136 10.2561 21.8161 8.99983 20.8395 8.99983H15.0003L12.949 2.84588C12.6451 1.93419 11.3555 1.93419 11.0516 2.84588L9.00032 8.99983Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  text: '<path d="M4 4.5C4 4.22386 4.22386 4 4.5 4H19.5C19.7761 4 20 4.22386 20 4.5V7.5C20 7.77614 19.7761 8 19.5 8C19.2239 8 19 7.77614 19 7.5V5H12.5V19H15C15.2761 19 15.5 19.2239 15.5 19.5C15.5 19.7761 15.2761 20 15 20H9C8.72386 20 8.5 19.7761 8.5 19.5C8.5 19.2239 8.72386 19 9 19H11.5V5H5V7.5C5 7.77614 4.77614 8 4.5 8C4.22386 8 4 7.77614 4 7.5V4.5Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  fill: '<path d="M18.364 5.63604C19.7763 7.04835 20.6221 8.81597 20.8989 10.6515C21.206 12.6876 19.4006 14 17.7313 14H15.5C14.6716 14 14 14.6716 14 15.5V17.7313C14 19.4006 12.6877 21.206 10.6516 20.8989C8.81603 20.6221 7.04837 19.7763 5.63604 18.364C2.12132 14.8492 2.12132 9.15076 5.63604 5.63604C9.15076 2.12132 14.8492 2.12132 18.364 5.63604ZM19.9101 10.8006C20.0981 12.0471 18.9918 13 17.7313 13H15.5C14.1193 13 13 14.1193 13 15.5V17.7313C13 18.9918 12.0472 20.0981 10.8007 19.9101C9.16928 19.6641 7.59931 18.913 6.34315 17.6569C3.21895 14.5327 3.21895 9.46734 6.34315 6.34315C9.46734 3.21895 14.5327 3.21895 17.6569 6.34315C18.913 7.59929 19.6641 9.16923 19.9101 10.8006ZM13 6.99998C13 7.55226 12.5523 7.99998 12 7.99998C11.4478 7.99998 11 7.55226 11 6.99998C11 6.4477 11.4478 5.99998 12 5.99998C12.5523 5.99998 13 6.44769 13 6.99998ZM8.86623 10.5001C9.14237 10.0219 8.9785 9.41026 8.5002 9.13412C8.02191 8.85798 7.41032 9.02185 7.13418 9.50015C6.85804 9.97844 7.02191 10.59 7.5002 10.8662C7.9785 11.1423 8.59009 10.9784 8.86623 10.5001ZM16.5002 10.8662C16.0219 11.1423 15.4103 10.9784 15.1342 10.5001C14.858 10.0219 15.0219 9.41026 15.5002 9.13412C15.9785 8.85798 16.5901 9.02185 16.8662 9.50015C17.1424 9.97844 16.9785 10.59 16.5002 10.8662ZM7.13418 15.5001C7.41032 15.9784 8.02191 16.1423 8.5002 15.8662C8.9785 15.59 9.14237 14.9784 8.86623 14.5001C8.59009 14.0219 7.9785 13.858 7.5002 14.1341C7.02191 14.4103 6.85804 15.0219 7.13418 15.5001Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  layers:
    '<path d="M6 7C6 6.44772 6.44772 6 7 6C7.55228 6 8 6.44772 8 7C8 7.55228 7.55228 8 7 8C6.44772 8 6 7.55228 6 7ZM10.5 6.5C10.2239 6.5 10 6.72386 10 7C10 7.27614 10.2239 7.5 10.5 7.5H17.5C17.7761 7.5 18 7.27614 18 7C18 6.72386 17.7761 6.5 17.5 6.5H10.5ZM10.5 16.5C10.2239 16.5 10 16.7239 10 17C10 17.2761 10.2239 17.5 10.5 17.5H17.5C17.7761 17.5 18 17.2761 18 17C18 16.7239 17.7761 16.5 17.5 16.5H10.5ZM10.5 11.5C10.2239 11.5 10 11.7239 10 12C10 12.2761 10.2239 12.5 10.5 12.5H17.5C17.7761 12.5 18 12.2761 18 12C18 11.7239 17.7761 11.5 17.5 11.5H10.5ZM6 12C6 11.4477 6.44772 11 7 11C7.55228 11 8 11.4477 8 12C8 12.5523 7.55228 13 7 13C6.44772 13 6 12.5523 6 12ZM7 16C6.44772 16 6 16.4477 6 17C6 17.5523 6.44772 18 7 18C7.55228 18 8 17.5523 8 17C8 16.4477 7.55228 16 7 16Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  canvas:
    '<path d="M17 7.70711L13.8536 10.8536C13.6583 11.0488 13.3417 11.0488 13.1464 10.8536C12.9512 10.6583 12.9512 10.3417 13.1464 10.1464L16.2929 7H13.5C13.2239 7 13 6.77614 13 6.5C13 6.22386 13.2239 6 13.5 6H17.5C17.7761 6 18 6.22386 18 6.5V10.5C18 10.7761 17.7761 11 17.5 11C17.2239 11 17 10.7761 17 10.5V7.70711ZM10.1464 13.1464C10.3417 12.9512 10.6583 12.9512 10.8536 13.1464C11.0488 13.3417 11.0488 13.6583 10.8536 13.8536L7.70711 17H10.5C10.7761 17 11 17.2239 11 17.5C11 17.7761 10.7761 18 10.5 18H6.5C6.22386 18 6 17.7761 6 17.5V13.5C6 13.2239 6.22386 13 6.5 13C6.77614 13 7 13.2239 7 13.5V16.2929L10.1464 13.1464Z" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"/>',
  front:
    '<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="m19 13l-7-6l-7 6"/><path d="m19 17l-7-6l-7 6"/></g>',
  forward:
    '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M12 20V4m-6 6l6-6l6 6"/>',
  rear: '<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="m19 11l-7 6l-7-6"/><path d="m19 7l-7 6l-7-6"/></g>',
  backward:
    '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M12 4v16m-6-6l6 6l6-6"/>',
  parent:
    '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M18 18L6 6m0 9V6h9"/>',
  clear:
    '<path d="M7.75 7.75L16.24 16.24" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.75 16.24L16.24 7.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  rename:
    '<path fill="none" stroke="currentColor" stroke-width="1.5" d="m14.36 4.079l.927-.927a3.932 3.932 0 0 1 5.561 5.561l-.927.927m-5.56-5.561s.115 1.97 1.853 3.707C17.952 9.524 19.92 9.64 19.92 9.64m0 0l-8.52 8.521c-.578.577-.867.866-1.185 1.114a6.6 6.6 0 0 1-1.211.749c-.364.173-.751.302-1.526.56l-3.281 1.094l-.802.268a1.06 1.06 0 0 1-1.342-1.342l.268-.802l1.094-3.281c.258-.775.387-1.162.56-1.526q.309-.647.749-1.211c.248-.318.537-.607 1.114-1.184l8.521-8.521m-10.162 17.6l-1.876-1.877"/>',
  edit: '<g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 12c0-3.771 0-5.657 1.172-6.828S6.229 4 10 4h4c3.771 0 5.657 0 6.828 1.172S22 8.229 22 12s0 5.657-1.172 6.828S17.771 20 14 20h-4c-3.771 0-5.657 0-6.828-1.172S2 15.771 2 12Z"/><path stroke-linecap="round" stroke-linejoin="round" d="M9 8.5H7.925c-.87 0-1.305 0-1.59.252a1 1 0 0 0-.083.084C6 9.12 6 9.555 6 10.425M9 8.5h1.075c.87 0 1.305 0 1.59.252q.043.04.083.084c.252.284.252.719.252 1.589M9 8.5v7m-2 0h4"/></g>',
  back: '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M20 12H4m6 6l-6-6l6-6"/>',
  fit: '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="m9 15l-7 7m0-5.857V22h5.857M15 9l7-7m0 5.857V2h-5.857"/>',
  focus:
    '<g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 12c0 5.523-4.477 10-10 10S2 17.523 2 12S6.477 2 12 2s10 4.477 10 10Z"/><path stroke-linecap="round" d="M2 12h3m14 0h3M12 22v-3m0-14V2"/><path stroke-linecap="round" stroke-linejoin="round" d="M10 12h4m-2 2v-4"/></g>',
  out: '<g fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11.5" cy="11.5" r="9.5"/><path stroke-linecap="round" d="M18.5 18.5L22 22M9 11.5h5"/></g>',
  in: '<g fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11.5" cy="11.5" r="9.5"/><path stroke-linecap="round" d="M18.5 18.5L22 22M9 11.5h2.5m0 0H14m-2.5 0V14m0-2.5V9"/></g>',
  undo: '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 7h11c1.87 0 2.804 0 3.5.402A3 3 0 0 1 19.598 8.5C20 9.196 20 10.13 20 12s0 2.804-.402 3.5a3 3 0 0 1-1.098 1.098C17.804 17 16.87 17 15 17H8m-1-7L4 7l3-3"/>',
  prev: '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M20 12H4m6 6l-6-6l6-6"/>',
  next: '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 12h16m-6 6l6-6l-6-6"/>',
}

export function menuIcon(tool: Item) {
  if (tool === 'actual') return '1:1'
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  // Только статические пути из набора, без данных документа.
  const glyph: Partial<Record<Item, string>> = {
    horizontal: '→',
    vertical: '↓',
    wrap: '↵',
    wrapFrame: '▢',
    layout: '⇥',
    tokens: '◆',
    repeat: '⧉',
    alignment: '☰',
    sizing: '↔',
    multi: '＋',
    sides: '↕',
    startAlign: '⇤',
    endAlign: '⇥',
    topAlign: '↑',
    bottomAlign: '↓',
    centerAlign: '↔',
    middleAlign: '↕',
    between: '⇥ ⇤',
    centerBoth: '⊹',
    leftPad: '←',
    rightPad: '→',
    topPad: '↑',
    bottomPad: '↓',
    corners: '◜',
    spacing: '↕',
    padAll: '□',
    previousPage: '←',
    morePage: '→',
    listen: '◉',
    practice: '▷',
  }
  if (glyph[tool]) return glyph[tool]!
  if (tool.startsWith('grid')) return tool.slice(4)
  if (tool.startsWith('hug')) return '→←'
  if (tool.startsWith('fixed')) return '↔'
  if (tool.startsWith('fill') && tool !== 'fill') return '←→'
  svg.innerHTML =
    paths[tool] ||
    paths[tool === 'typeStyle' || tool === 'fontToken' ? 'text' : tool.endsWith('Style') ? 'layers' : 'fill']!

  return svg
}
