// Kripto Korku & Açgözlülük Endeksi (alternative.me, ücretsiz, anahtar gerekmez)

const LABELS = {
  "Extreme Fear": "Aşırı Korku",
  Fear: "Korku",
  Neutral: "Nötr",
  Greed: "Açgözlülük",
  "Extreme Greed": "Aşırı Açgözlülük",
};

export async function fetchFearGreed() {
  const res = await fetch("https://api.alternative.me/fng/?limit=2");
  if (!res.ok) throw new Error(`Endeks alınamadı: ${res.status}`);
  const { data } = await res.json();
  const today = +data[0].value;
  const yesterday = +data[1].value;
  return { value: today, yesterday, label: LABELS[data[0].value_classification] ?? data[0].value_classification, text: describe(today) };
}

function describe(v) {
  if (v <= 25) return "Piyasada panik var, çoğu kişi satıyor. Tarihsel olarak bu dönemler bazen iyi alım fırsatı olmuştur, ama düşüş sürebilir; acele etme.";
  if (v <= 45) return "Piyasa tedirgin. Yatırımcılar temkinli davranıyor.";
  if (v <= 55) return "Piyasa dengede, belirgin bir duygu hakim değil.";
  if (v <= 75) return "Piyasa iyimser, alıcılar istekli. Aşırıya kaçmadığı sürece sağlıklı.";
  return "Piyasada coşku var, herkes alıyor. Tarihsel olarak bu dönemler genelde düzeltmeyle sonuçlanmıştır; dikkatli ol.";
}
