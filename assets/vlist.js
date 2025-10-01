// 簡易仮想リスト（固定目安高さ）
export function createVirtualList({ container, rowHeight = 90, getCount, renderRow, onRowClick }) {
  const spacerTop = document.createElement('div');
  const viewport = document.createElement('div');
  const spacerBottom = document.createElement('div');
  spacerTop.style.height = '0px';
  spacerBottom.style.height = '0px';
  container.append(spacerTop, viewport, spacerBottom);

  function redraw() {
    const count = getCount();
    const contH = container.clientHeight;
    const scrollTop = container.scrollTop;

    const firstIdx = Math.max(0, Math.floor(scrollTop / rowHeight) - 5);
    const visibleCount = Math.ceil(contH / rowHeight) + 10;
    const lastIdx = Math.min(count - 1, firstIdx + visibleCount);

    spacerTop.style.height = `${firstIdx * rowHeight}px`;
    spacerBottom.style.height = `${Math.max(0, (count - lastIdx - 1) * rowHeight)}px`;

    viewport.innerHTML = '';
    for (let i = firstIdx; i <= lastIdx; i++) {
      const row = document.createElement('div');
      renderRow(i, row);
      row.addEventListener('click', () => onRowClick && onRowClick(i));
      viewport.appendChild(row);
    }
  }

  container.addEventListener('scroll', () => requestAnimationFrame(redraw));
  window.addEventListener('resize', () => requestAnimationFrame(redraw));

  // 初回
  requestAnimationFrame(redraw);

  return {
    refresh: () => requestAnimationFrame(redraw)
  };
}
