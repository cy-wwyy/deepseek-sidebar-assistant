/**
 * 页面内窗口覆盖在网页之上时，轮子滚动不应在边界处继续传给网页。
 * 返回清理函数，供 React effect 使用。
 */
export function containWheelScroll(root: HTMLElement): () => void {
  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.deltaY === 0) return;

    const target = event.target instanceof Element ? event.target : null;
    let element = target;
    let scroller: HTMLElement | null = null;
    while (element && element !== root) {
      if (element instanceof HTMLElement) {
        const overflowY = getComputedStyle(element).overflowY;
        if (
          (overflowY === 'auto' ||
            overflowY === 'scroll' ||
            overflowY === 'overlay') &&
          element.scrollHeight > element.clientHeight + 1
        ) {
          scroller = element;
          break;
        }
      }
      element = element.parentElement;
    }

    // 指针位于标题栏、输入区等非滚动区域时，也由页面内窗口消化滚动。
    if (!scroller) {
      event.preventDefault();
      return;
    }

    const atTop = scroller.scrollTop <= 0.5;
    const atBottom =
      scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 0.5;
    if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) {
      event.preventDefault();
    }
  };

  root.addEventListener('wheel', onWheel, { passive: false });
  return () => root.removeEventListener('wheel', onWheel);
}
