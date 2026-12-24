// T-0075：官網照片浮水印。
// 原圖照樣放在 Cloudinary；網址多一段指令，Cloudinary 送出照片時才疊上 hm.pythons。
// 樣式跟 Studio 一樣：右下角、斜體、70% 不透明，另外加淡陰影，淺色和深色背景都看得清楚。
// f_auto,q_auto 讓 Cloudinary 自動挑格式和畫質，照片會變小。
// 以後換樣式只改 WATERMARK 這一行；withWatermark() 會把舊樣式的網址換成新樣式。
export const WATERMARK = 'l_text:Playfair%20Display_80_bold_italic:hm.pythons,co_rgb:F5EFE6'
  + '/e_shadow:35,co_rgb:1E120C,x_2,y_2/c_scale,fl_relative,w_0.18/o_70'
  + '/fl_layer_apply,g_south_east,x_0.03,y_0.03/f_auto,q_auto';
export const MAX_PHOTOS = 6;

const UPLOAD = 'https://res.cloudinary.com/dzfnc1h7k/image/upload/';
// 從 l_text:…hm.pythons 開始、到 fl_layer_apply 結束（後面可能接 f_auto,q_auto）的那一段，就是我們加的浮水印。
const OURS = /^l_text:[^/]*hm\.pythons[^/]*\/(?:[^/]+\/)*?fl_layer_apply[^/]*\/(?:f_auto,q_auto\/)?/;

/** 只有自己 Cloudinary 帳號的照片能加浮水印；標籤圖、本機測試照片、其他網站的圖都照原樣。 */
export const canWatermark = url => typeof url === 'string' && url.startsWith(UPLOAD) && url.length > UPLOAD.length;
export const hasWatermark = url => canWatermark(url) && OURS.test(url.slice(UPLOAD.length));

export function withoutWatermark(url) {
  return hasWatermark(url) ? UPLOAD + url.slice(UPLOAD.length).replace(OURS, '') : url;
}

export function withWatermark(url) {
  return canWatermark(url) ? UPLOAD + WATERMARK + '/' + withoutWatermark(url).slice(UPLOAD.length) : url;
}
