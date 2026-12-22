import { nodeSize } from './tikz';

const xy = p => [p.x.value, p.y.value];
function border(point, other) {
  const [x, y] = xy(point);
  if (!point.node) return [x, y];
  const dx = other.x.value - x;
  const dy = other.y.value - y;
  if (!dx && !dy) return [x, y];
  const [w, h] = nodeSize(point.node);
  const distance = point.node.style.shape === 'circle' ? Math.hypot(dx / w, dy / h) : Math.max(Math.abs(dx / w), Math.abs(dy / h));
  return [x + dx / (2 * distance), y + dy / (2 * distance)];
}
function captionPosition(el) {
  const [x, y] = xy(el.b);
  const width = 0.19 * el.caption.text.length + 0.16;
  const side = el.caption.side;
  return [x + (side === 'right' ? width / 2 : side === 'left' ? -width / 2 : 0),
    y + (side === 'above' ? .26 : side === 'below' ? -.26 : 0), width];
}
function box(element) {
  const [x, y] = xy(element.a);
  if (element.b) {
    const [bx, by] = xy(element.b);
    if (element.caption) {
      const [cx, cy, w] = captionPosition(element);
      return [Math.min(x, bx, cx - w / 2), Math.min(y, by, cy - .23),
        Math.max(x, bx, cx + w / 2), Math.max(y, by, cy + .23)];
    }
    return [Math.min(x, bx), Math.min(y, by), Math.max(x, bx), Math.max(y, by)];
  }
  const [w, h] = element.rx ? [2 * element.rx.value, 2 * element.ry.value] : nodeSize(element);
  return [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
}

export function tikzViewBox(model, padding = 0.12) {
  const bounds = model.elements.map(box);
  if (!bounds.length) return [-1, -1, 2, 2];
  const minX = Math.min(...bounds.map(b => b[0])) - padding;
  const minY = Math.min(...bounds.map(b => b[1])) - padding;
  const maxX = Math.max(...bounds.map(b => b[2])) + padding;
  const maxY = Math.max(...bounds.map(b => b[3])) + padding;
  return [minX, -maxY, maxX - minX, maxY - minY];
}

function arrow(tip, from, color) {
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const length = Math.hypot(dx, dy);
  if (!length) return '';
  const ux = dx / length, uy = dy / length;
  const x = tip[0] - ux * 0.14, y = tip[1] - uy * 0.14;
  return `<polygon fill="${color}" stroke="none" points="${tip[0]},${-tip[1]} ${x - uy * .045},${-y - ux * .045} ${x + uy * .045},${-y + ux * .045}"/>`;
}

export function tikzDescription(el) {
  if (el.kind === 'node') return 'Node ' + (el.name ? el.name + ' ' : '') + (el.label || '(empty)');
  if (el.kind === 'line' && (el.a.node || el.b.node)) {
    const endpoint = p => p.node?.name || '(' + xy(p).join(', ') + ')';
    return 'Edge from ' + endpoint(el.a) + ' to ' + endpoint(el.b);
  }
  return el.kind[0].toUpperCase() + el.kind.slice(1);
}

export function tikzSvg(model, view = tikzViewBox(model), selected = null) {
  const interactive = selected !== null;
  let markup = '';
  let handle = '';
  for (const [i, el] of model.elements.entries()) {
    const { stroke, fill, width, arrows } = el.style;
    const [x, y] = xy(el.a);
    const [left, bottom, right, top] = box(el);
    let shape;
    if (el.kind === 'line') {
      const a = border(el.a, el.b), b = border(el.b, el.a);
      const endpoints = `x1="${a[0]}" y1="${-a[1]}" x2="${b[0]}" y2="${-b[1]}"`;
      shape = `<line ${endpoints}/>` + (arrows.includes('>') ? arrow(b, a, stroke) : '') + (arrows.includes('<') ? arrow(a, b, stroke) : '');
      if (el.caption) {
        const [cx, cy] = captionPosition(el);
        shape += `<text x="${cx}" y="${-cy}" fill="${el.style.text}" stroke="none" font-size=".351" font-family="serif" text-anchor="middle" dominant-baseline="central">${el.caption.text}</text>`;
      }
      if (interactive) shape += `<line ${endpoints} stroke="transparent" stroke-width=".18"/>`;
    } else {
      shape = el.kind === 'rectangle' || (el.kind === 'node' && el.style.shape === 'rectangle')
        ? `<rect x="${left}" y="${-top}" width="${right - left}" height="${top - bottom}"/>`
        : `<ellipse cx="${x}" cy="${-y}" rx="${(right - left) / 2}" ry="${(top - bottom) / 2}"/>`;
      if (el.kind === 'node') {
        // parseTikz restricts labels to literal text without XML metacharacters.
        shape += `<text x="${x}" y="${-y}" fill="${el.style.text}" stroke="none" font-family="serif" font-size=".351" font-style="${el.mathLabel ? 'italic' : 'normal'}" text-anchor="middle" dominant-baseline="central">${el.label}</text>`;
      }
    }
    markup += `<g ${interactive ? 'data-element="' + i + '" pointer-events="all"' : ''} fill="${fill}" stroke="${stroke}" stroke-width="${width}">${shape}</g>`;
    if (i === selected) {
      const [hx, hy] = el.b ? xy(el.b) : [right, top];
      handle = `<rect x="${left - .04}" y="${-top - .04}" width="${right - left + .08}" height="${top - bottom + .08}" fill="none" stroke="#2563eb" stroke-width=".016" stroke-dasharray=".08 .04" pointer-events="none"/><circle data-resize="${i}" cx="${hx}" cy="${-hy}" r=".10" fill="#fff" stroke="#2563eb" stroke-width=".035"/>`;
    }
  }
  const cm = 96 / 2.54;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view.join(' ')}" width="${view[2] * cm}" height="${view[3] * cm}">${markup}${handle}</svg>`;
}
