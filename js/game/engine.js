// Kaldıraçlı işlem simülatörü (izole marjin, vadeli işlem mantığı).
// Saf hesap modülüdür: DOM'a dokunmaz, böylece ayrı test edilebilir.

export const FEE_RATE = 0.0005;        // açılış ve kapanışta pozisyon büyüklüğünün %0,05'i
export const MAINTENANCE_RATE = 0.005; // teminat, pozisyonun %0,5'ine düşerse tasfiye
export const MAX_LEVERAGE = 50;

// Pozisyon aç. margin: ayrılan teminat ($), leverage: kaldıraç, price: giriş fiyatı
// slPct / tpPct: girişten yüzde uzaklık (ör. 2 = %2), boşsa null
export function openPosition({ side, margin, leverage, price, slPct = null, tpPct = null }) {
  const size = margin * leverage; // pozisyon büyüklüğü ($)
  const dir = side === "long" ? 1 : -1;
  const liqMove = 1 / leverage - MAINTENANCE_RATE; // fiyatın ters yönde bu oranda gitmesi tasfiye
  return {
    side,
    dir,
    margin,
    leverage,
    size,
    entry: price,
    qty: size / price,
    openFee: size * FEE_RATE,
    liq: price * (1 - dir * liqMove),
    sl: slPct ? price * (1 - (dir * slPct) / 100) : null,
    tp: tpPct ? price * (1 + (dir * tpPct) / 100) : null,
  };
}

// Belli bir fiyattaki gerçekleşmemiş kâr/zarar (ücretler hariç)
export function unrealized(pos, price) {
  return pos.dir * (price - pos.entry) * pos.qty;
}

// Pozisyonu kapat: bakiyeye dönecek net sonucu hesapla
export function closeAt(pos, price, reason) {
  if (reason === "liq") {
    // Tasfiyede teminatın tamamı gider
    return { exit: pos.liq, pnl: -pos.margin - pos.openFee, reason };
  }
  const gross = unrealized(pos, price);
  const closeFee = pos.qty * price * FEE_RATE;
  // İzole marjin: kayıp teminattan büyük olamaz
  const pnl = Math.max(gross, -pos.margin) - pos.openFee - closeFee;
  return { exit: price, pnl, reason };
}

// Yeni bir mum geldiğinde pozisyonun stop / hedef / tasfiye ile kapanıp kapanmadığını kontrol et.
// Aynı mumda hem stop hem hedef olduysa temkinli davran: önce kötü olanın olduğunu varsay.
// Fiyat mumu boşlukla (gap) açtıysa, emir açılış fiyatından gerçekleşir.
export function checkCandle(pos, candle) {
  const adverse = pos.dir === 1 ? candle.low : candle.high;   // aleyhe en uç fiyat
  const favorable = pos.dir === 1 ? candle.high : candle.low; // lehe en uç fiyat
  const worse = (a, b) => (pos.dir === 1 ? a <= b : a >= b);  // a, b'den daha kötü/eşit mi

  // Stop, tasfiyeden önce gelir (stop tasfiye seviyesinin gerisinde olmalı)
  if (pos.sl != null && worse(pos.sl, pos.liq) === false && worse(adverse, pos.sl)) {
    const fill = worse(candle.open, pos.sl) ? candle.open : pos.sl;
    // Gap, tasfiye seviyesini de geçtiyse tasfiye olur
    if (worse(fill, pos.liq)) return closeAt(pos, pos.liq, "liq");
    return closeAt(pos, fill, "sl");
  }
  if (worse(adverse, pos.liq)) return closeAt(pos, pos.liq, "liq");

  const better = (a, b) => (pos.dir === 1 ? a >= b : a <= b); // a, b'den daha iyi/eşit mi
  if (pos.tp != null && better(favorable, pos.tp)) {
    const fill = better(candle.open, pos.tp) ? candle.open : pos.tp;
    return closeAt(pos, fill, "tp");
  }
  return null;
}
