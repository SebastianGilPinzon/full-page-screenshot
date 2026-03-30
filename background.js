chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'captureFullPage') {
    captureFullPage(message.tabId, message.options)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true; // keep channel open for async response
  }
});

async function captureFullPage(tabId, options) {
  const { format, quality, scrollDelay } = options;

  // Inject the content script to get page dimensions and control scrolling
  const [{ result: pageInfo }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: getPageInfo
  });

  const { scrollHeight, viewportHeight, viewportWidth, devicePixelRatio } = pageInfo;
  const totalSteps = Math.ceil(scrollHeight / viewportHeight);
  const captures = [];

  // Scroll to top first
  await chrome.scripting.executeScript({
    target: { tabId },
    func: scrollTo,
    args: [0]
  });
  await delay(scrollDelay);

  for (let step = 0; step < totalSteps; step++) {
    const scrollY = step * viewportHeight;
    const isLast = step === totalSteps - 1;

    // Scroll to position
    await chrome.scripting.executeScript({
      target: { tabId },
      func: scrollTo,
      args: [scrollY]
    });
    await delay(scrollDelay);

    // Get actual scroll position (may differ at bottom of page)
    const [{ result: actualScroll }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => window.scrollY
    });

    // Capture visible tab
    const dataUrl = await chrome.tabs.captureVisibleTab(null, {
      format: format === 'jpeg' ? 'jpeg' : 'png',
      quality: format === 'jpeg' ? quality : undefined
    });

    captures.push({
      dataUrl,
      scrollY: actualScroll,
      isLast
    });

    // Report progress
    const percent = Math.round(((step + 1) / totalSteps) * 90);
    chrome.runtime.sendMessage({
      action: 'captureProgress',
      percent,
      text: `Capturing... ${step + 1}/${totalSteps}`
    });
  }

  // Report stitching phase
  chrome.runtime.sendMessage({
    action: 'captureProgress',
    percent: 92,
    text: 'Stitching images...'
  });

  // Stitch images in an offscreen approach using a canvas in content script
  const [{ result: finalDataUrl }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: stitchScreenshots,
    args: [captures, scrollHeight, viewportHeight, viewportWidth, devicePixelRatio, format, quality]
  });

  // Scroll back to top
  await chrome.scripting.executeScript({
    target: { tabId },
    func: scrollTo,
    args: [0]
  });

  // Report saving
  chrome.runtime.sendMessage({
    action: 'captureProgress',
    percent: 96,
    text: 'Saving file...'
  });

  // Download the final image
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  // Get page title for filename
  const [{ result: pageTitle }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => document.title
  });

  const safeName = (pageTitle || 'screenshot')
    .replace(/[^a-zA-Z0-9_\- ]/g, '')
    .trim()
    .slice(0, 60)
    .replace(/\s+/g, '_');

  await chrome.downloads.download({
    url: finalDataUrl,
    filename: `screenshots/${safeName}_${timestamp}.${ext}`,
    saveAs: false
  });

  chrome.runtime.sendMessage({
    action: 'captureProgress',
    percent: 100,
    text: 'Done! Screenshot saved.'
  });
}

function getPageInfo() {
  return {
    scrollHeight: Math.max(
      document.body.scrollHeight,
      document.documentElement.scrollHeight
    ),
    viewportHeight: window.innerHeight,
    viewportWidth: window.innerWidth,
    devicePixelRatio: window.devicePixelRatio || 1
  };
}

function scrollTo(y) {
  window.scrollTo(0, y);
}

function stitchScreenshots(captures, scrollHeight, viewportHeight, viewportWidth, dpr, format, quality) {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = viewportWidth * dpr;
    canvas.height = scrollHeight * dpr;
    const ctx = canvas.getContext('2d');

    let loaded = 0;

    captures.forEach((cap, index) => {
      const img = new Image();
      img.onload = () => {
        const yPos = cap.scrollY * dpr;

        if (cap.isLast) {
          // For the last capture, only draw the portion that extends beyond previous captures
          const expectedY = (captures.length - 1) * viewportHeight;
          const overlap = expectedY - cap.scrollY;
          if (overlap > 0) {
            const srcY = overlap * dpr;
            const srcH = img.height - srcY;
            const destY = yPos * 1 + srcY;
            ctx.drawImage(img, 0, srcY, img.width, srcH, 0, destY, img.width, srcH);
          } else {
            ctx.drawImage(img, 0, yPos);
          }
        } else {
          ctx.drawImage(img, 0, yPos);
        }

        loaded++;
        if (loaded === captures.length) {
          const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
          const q = format === 'jpeg' ? quality / 100 : undefined;
          resolve(canvas.toDataURL(mimeType, q));
        }
      };
      img.src = cap.dataUrl;
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
