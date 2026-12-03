// Toolbar button opens the client in its own tab, reusing an existing one if present.
// worker.js holds what the edition needs from the service worker besides this.
import "./worker.js";

const PAGE = chrome.runtime.getURL("mail.html");
// The mail tabs that are open, found as the extension's own pages, since without the "tabs"
// permission no tab's address can be seen: [{ tabId, windowId, ... }], one for each tab.
const mailTabs = () => chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [PAGE], frameIds: [0] });

chrome.action.onClicked.addListener(async () => {
  const [tab] = await mailTabs();
  if (tab) {
    await chrome.tabs.update(tab.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: PAGE });
  }
});

// The new-mail dot on the toolbar button belongs to an open mail tab; with none left, the
// button returns to the plain icon.
chrome.tabs.onRemoved.addListener(async id => {
  if (!(await mailTabs()).some(t => t.tabId !== id)) chrome.action.setIcon({ path: { 16: "icons/16.png", 32: "icons/32.png" } }).catch(() => {});
});
