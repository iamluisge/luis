const storePhone = (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "").replace(/\D/g, "");

/** Para escribirle a la tienda. wa.me abre siempre el WhatsApp normal: a WhatsApp Business hay que llamarlo aparte, y cada teléfono lo hace a su manera. En la computadora no hay dos: "business" es nulo. Solo en el navegador. */
export function whatsappLinks(text: string): { normal: string; business: string | null } {
  const query = `phone=${storePhone}&text=${encodeURIComponent(text)}`;
  const normal = `https://wa.me/${storePhone}?text=${encodeURIComponent(text)}`;
  const isAndroid = /android/i.test(navigator.userAgent);
  const isApple = /iphone|ipad|ipod/i.test(navigator.userAgent) || /macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  return {
    normal,
    business: isApple ? `whatsapp-smb://send?${query}` : isAndroid ? `intent://send?${query}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=${encodeURIComponent(normal)};end` : null,
  };
}
