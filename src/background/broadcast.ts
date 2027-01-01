/** 向所有已打开普通 http/https 标签页的 content script 广播消息；无脚本的页面忽略。 */
export async function sendMessageToHttpTabs(message: unknown): Promise<void> {
  let tabs: Array<{ id?: number; url?: string }> = [];
  try {
    tabs = await chrome.tabs.query({});
  } catch {
    return;
  }
  for (const tab of tabs) {
    if (
      typeof tab.id !== 'number' ||
      typeof tab.url !== 'string' ||
      !/^https?:\/\//i.test(tab.url)
    ) {
      continue;
    }
    try {
      await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      // 受限页面或没有 content script
    }
  }
}
