function createGmXhrError(message, response) {
  const error = new Error(message);
  error.response = response;
  return error;
}

export function gmXhr(options, sendRequest = GM_xmlhttpRequest) {
  return new Promise((resolve, reject) => {
    const { signal } = options;
    if (signal?.aborted) {
      reject(createGmXhrError("请求已中止"));
      return;
    }
    let handle = null;
    let settled = false;
    const cleanup = () => {
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      handle?.abort?.();
      reject(createGmXhrError("请求已中止"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    handle = sendRequest({
      timeout: 20000,
      ...options,
      signal: undefined,
      onload: (response) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(response);
      },
      onerror: (response) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(createGmXhrError("网络请求失败", response));
      },
      ontimeout: (response) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(createGmXhrError("网络请求超时", response));
      },
    });
  });
}
