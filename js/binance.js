// Binance herkese açık piyasa verisi (API anahtarı gerekmez).
// Belgeler: https://developers.binance.com/docs/binance-spot-api-docs

const REST = "https://api.binance.com/api/v3";
const WS = "wss://stream.binance.com:9443/ws";

// Geçmiş mumları çeker. interval: "1m","5m","15m","1h","4h","1d" ...
export async function fetchCandles(symbol, interval, limit = 500) {
  const url = `${REST}/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance hatası: ${res.status}`);
  const rows = await res.json();
  return rows.map(toCandle);
}

// Canlı mum akışı. Her güncellemede onCandle(candle, isClosed) çağrılır.
// Döndürülen fonksiyon bağlantıyı kapatır.
export function subscribeCandles(symbol, interval, onCandle) {
  let ws;
  let closedByUser = false;
  let retry;

  const connect = () => {
    ws = new WebSocket(`${WS}/${symbol.toLowerCase()}@kline_${interval}`);
    ws.onmessage = (e) => {
      if (closedByUser) return; // kapatılırken gelen eski mesajları yok say
      const k = JSON.parse(e.data).k;
      onCandle(
        {
          time: Math.floor(k.t / 1000),
          open: +k.o,
          high: +k.h,
          low: +k.l,
          close: +k.c,
          volume: +k.v,
        },
        k.x
      );
    };
    ws.onclose = () => {
      if (!closedByUser) retry = setTimeout(connect, 3000); // koparsa yeniden bağlan
    };
  };
  connect();

  return () => {
    closedByUser = true;
    clearTimeout(retry);
    ws?.close();
  };
}

function toCandle(r) {
  return {
    time: Math.floor(r[0] / 1000), // grafik kütüphanesi saniye ister
    open: +r[1],
    high: +r[2],
    low: +r[3],
    close: +r[4],
    volume: +r[5],
  };
}
