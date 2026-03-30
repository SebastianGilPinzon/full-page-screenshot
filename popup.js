const captureBtn = document.getElementById('capture-btn');
const formatSelect = document.getElementById('format');
const qualityInput = document.getElementById('quality');
const qualityValue = document.getElementById('quality-value');
const scrollDelayInput = document.getElementById('scroll-delay');
const statusDiv = document.getElementById('status');
const progressFill = document.getElementById('progress-fill');
const statusText = document.getElementById('status-text');

qualityInput.addEventListener('input', () => {
  qualityValue.textContent = `${qualityInput.value}%`;
});

captureBtn.addEventListener('click', async () => {
  captureBtn.disabled = true;
  statusDiv.classList.remove('hidden');
  statusText.textContent = 'Starting capture...';
  progressFill.style.width = '0%';

  const options = {
    format: formatSelect.value,
    quality: parseInt(qualityInput.value, 10),
    scrollDelay: parseInt(scrollDelayInput.value, 10)
  };

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    chrome.runtime.sendMessage(
      { action: 'captureFullPage', tabId: tab.id, options },
      (response) => {
        if (response?.success) {
          statusText.textContent = 'Done! Screenshot saved.';
          progressFill.style.width = '100%';
        } else {
          statusText.textContent = `Error: ${response?.error || 'Unknown error'}`;
        }
        captureBtn.disabled = false;
      }
    );

    // Listen for progress updates
    chrome.runtime.onMessage.addListener(function listener(msg) {
      if (msg.action === 'captureProgress') {
        progressFill.style.width = `${msg.percent}%`;
        statusText.textContent = msg.text;
        if (msg.percent >= 100) {
          chrome.runtime.onMessage.removeListener(listener);
        }
      }
    });
  } catch (err) {
    statusText.textContent = `Error: ${err.message}`;
    captureBtn.disabled = false;
  }
});
