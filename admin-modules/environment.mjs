// Local/unknown hosts always use offline data. A URL parameter cannot enable production.
export function environmentFor(hostname = '') {
  return ['hmpython.netlify.app', 'hmpythons.com', 'www.hmpythons.com'].includes(hostname.toLowerCase()) ? 'production' : 'preview';
}
export const MODE = environmentFor(globalThis.location?.hostname);
export const IS_PREVIEW = MODE === 'preview';

export function installPreviewProtection() {
  if (!IS_PREVIEW || !globalThis.document) return;
  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    // Image uploads are represented by a local data URL, never sent to Cloudinary.
    if (url.hostname === 'api.cloudinary.com' && options?.body instanceof FormData) {
      const file = options.body.get('file');
      if (!(file instanceof Blob)) throw new Error('請選擇本機測試照片');
      const secure_url = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      return new Response(JSON.stringify({ secure_url }), { status: 200 });
    }
    if (url.origin !== location.origin || url.pathname.startsWith('/.netlify/')) {
      throw new Error('離線測試模式：已阻止連接外部服務或正式後端');
    }
    return nativeFetch(input, options);
  };
  const banner = document.createElement('div');
  banner.id = 'admin-environment-banner';
  banner.setAttribute('role', 'status');
  banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#174b3b;color:white;padding:10px 16px;text-align:center;font:14px sans-serif;box-shadow:0 2px 8px #0003';
  banner.textContent = '離線測試模式｜僅使用這台瀏覽器的虛構資料，照片不會上傳；不連正式 Firebase。';
  document.body.prepend(banner);
  document.body.style.paddingTop = '44px';
}
installPreviewProtection();
