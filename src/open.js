chrome.action.onClicked.addListener(tab => {
  const url = new URL(chrome.runtime.getURL('reader.html'));
  if (/^(https?|file):/.test(tab.url)) url.hash = encodeURIComponent(tab.url);
  chrome.tabs.create({url:url.href, index:tab.index+1});
});
