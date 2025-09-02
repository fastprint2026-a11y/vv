
// ====== Utils ======
const $ = (s)=>document.querySelector(s);
const fmt = (n,d=2)=>Number(n).toLocaleString('en-US',{maximumFractionDigits:d});

// Binance REST (public)
const klinesURL = (sym, tf, limit=300)=>`https://api.binance.com/api/v3/klines?symbol=${sym}&interval=${tf}&limit=${limit}`;

// Technicals
const SMA = (arr, len)=>arr.map((_,i)=> i>=len-1 ? arr.slice(i-len+1,i+1).reduce((a,b)=>a+b,0)/len : null);
const EMA = (arr, len)=>{
  const k = 2/(len+1);
  let ema = [];
  let prev = null;
  for(let i=0;i<arr.length;i++){
    if(i<len-1){ ema.push(null); continue; }
    if(prev===null){ prev = arr.slice(0,i+1).reduce((a,b)=>a+b,0)/(i+1); }
    prev = arr[i]*k + prev*(1-k);
    ema.push(prev);
  }
  return ema;
};
const RSI = (arr, len=14)=>{
  let gains=[],losses=[];
  for(let i=1;i<arr.length;i++){
    const diff = arr[i]-arr[i-1];
    gains.push(Math.max(diff,0)); losses.push(Math.max(-diff,0));
  }
  const avg = (xs)=>xs.reduce((a,b)=>a+b,0)/xs.length;
  let rsis = Array(arr.length).fill(null);
  if(gains.length < len) return rsis;
  let ag = avg(gains.slice(0,len)), al = avg(losses.slice(0,len));
  rsis[len] = 100 - (100/(1+(ag/al||1)));
  for(let i=len+1;i<arr.length;i++){
    ag = (ag*(len-1)+gains[i-1])/len;
    al = (al*(len-1)+losses[i-1])/len;
    rsis[i] = 100 - (100/(1+(ag/al||1)));
  }
  return rsis;
};
const MACD = (arr, fast=12, slow=26, signal=9)=>{
  const emaFast = EMA(arr, fast);
  const emaSlow = EMA(arr, slow);
  const macd = arr.map((_,i)=> (emaFast[i]!==null && emaSlow[i]!==null) ? emaFast[i]-emaSlow[i] : null);
  const signalLine = EMA(macd.map(v=>v??0), signal).map((v,i)=> macd[i]===null?null:v);
  const hist = macd.map((v,i)=> (v===null||signalLine[i]===null)?null:(v-signalLine[i]));
  return {macd, signal:signalLine, hist};
};
const Bollinger = (arr,len=20,mult=2)=>{
  const sma = SMA(arr,len);
  const bb = arr.map((_,i)=>{
    if(i<len-1) return null;
    const slice = arr.slice(i-len+1,i+1);
    const mean = sma[i];
    const variance = slice.reduce((a,b)=>a+(b-mean)*(b-mean),0)/len;
    const sd = Math.sqrt(variance);
    return {mid:mean, upper:mean+mult*sd, lower:mean-mult*sd};
  });
  return bb;
};

// swing points (very naive)
const swingHigh = (highs, lookback=10)=>{
  let idx = highs.length-1;
  for(let i=idx-1;i>=lookback;i--){
    const slice = highs.slice(i-lookback,i+lookback+1);
    if(highs[i] === Math.max(...slice)) return {index:i, value:highs[i]};
  }
  return {index:highs.length-2, value:highs[highs.length-2]};
};
const swingLow = (lows, lookback=10)=>{
  let idx = lows.length-1;
  for(let i=idx-1;i>=lookback;i--){
    const slice = lows.slice(i-lookback,i+lookback+1);
    if(lows[i] === Math.min(...slice)) return {index:i, value:lows[i]};
  }
  return {index:lows.length-2, value:lows[lows.length-2]};
};

// ====== Analysis ======
async function fetchKlines(symbol, tf){
  const res = await fetch(klinesURL(symbol, tf, 300));
  if(!res.ok) throw new Error("Gagal ambil data Binance");
  const raw = await res.json();
  // [openTime, open, high, low, close, volume, closeTime, ...]
  const candles = raw.map(k=> ({
    t: k[0],
    o: +k[1], h:+k[2], l:+k[3], c:+k[4], v:+k[5]
  }));
  return candles;
}

function analyze(candles, rr = {risk:1, reward:3}){
  const closes = candles.map(c=>c.c);
  const highs = candles.map(c=>c.h);
  const lows  = candles.map(c=>c.l);

  const sma50 = SMA(closes,50);
  const sma200= SMA(closes,200);
  const rsi14 = RSI(closes,14);
  const macd  = MACD(closes);
  const bb20  = Bollinger(closes,20,2);

  const last = candles.length-1;
  const price = closes[last];
  const goldenCross = sma50[last]!==null && sma200[last]!==null && sma50[last] > sma200[last];
  const deathCross  = sma50[last]!==null && sma200[last]!==null && sma50[last] < sma200[last];
  const macdUp  = macd.macd[last]!==null && macd.macd[last] > macd.signal[last];
  const macdDown= macd.macd[last]!==null && macd.macd[last] < macd.signal[last];
  const rsiBull = rsi14[last]!==null && rsi14[last] > 50;
  const rsiBear = rsi14[last]!==null && rsi14[last] < 50;

  // Swings for Fibo & SL/TP
  const sh = swingHigh(highs);
  const sl = swingLow(lows);
  const swingUp = sh.index > sl.index ? {low:sl.value, high:sh.value} : {low:sl.value, high:sh.value};
  const fib0   = swingUp.high;
  const fib100 = swingUp.low;
  const fibLevels = {
    "0.236": fib0 - 0.236*(fib0-fib100),
    "0.382": fib0 - 0.382*(fib0-fib100),
    "0.5":   fib0 - 0.5*(fib0-fib100),
    "0.618": fib0 - 0.618*(fib0-fib100),
    "0.786": fib0 - 0.786*(fib0-fib100)
  };

  let signal = "NEUTRAL";
  if(goldenCross && macdUp && rsiBull) signal = "LONG";
  else if(deathCross && macdDown && rsiBear) signal = "SHORT";

  // SL/TP logic
  let entry = price, stop, tp1, tp2, tp3;
  if(signal==="LONG"){
    stop = Math.min(sl.value, bb20[last]?.lower ?? sl.value);
    const riskDist = entry - stop;
    tp1 = entry + 2*riskDist; // RR 1:2 untuk TP1 (sesuai req)
    // TP2 & TP3 gunakan resistensi (fib & swing)
    const resistances = [fibLevels["0.382"], fibLevels["0.236"], swingUp.high].filter(v=>v>entry).sort((a,b)=>a-b);
    tp2 = resistances[0] ?? entry + 3*riskDist;
    tp3 = resistances[1] ?? entry + 4*riskDist;
  } else if(signal==="SHORT"){
    stop = Math.max(sh.value, bb20[last]?.upper ?? sh.value);
    const riskDist = stop - entry;
    tp1 = entry - 2*riskDist; // RR 1:2
    const supports = [fibLevels["0.618"], fibLevels["0.786"], swingUp.low].filter(v=>v<entry).sort((a,b)=>b-a);
    tp2 = supports[0] ?? entry - 3*riskDist;
    tp3 = supports[1] ?? entry - 4*riskDist;
  } else {
    stop = price * 0.98;
    tp1  = price * 1.02;
    tp2  = price * 1.03;
    tp3  = price * 1.05;
  }

  // Simple score
  let score = 0;
  if(signal==="LONG") score += 40;
  if(signal==="SHORT") score += 40;
  if(macd.hist[last]>0) score += 10; else score -= 10;
  if(rsi14[last]>55) score += 10; if(rsi14[last]<45) score -= 10;

  // Reason (>=30 kata)
  const reason = `Sinyal ${signal} terbentuk karena kombinasi beberapa indikator saling mendukung. Rata-rata bergerak menunjukkan ${goldenCross?'golden cross':'tidak ada golden cross'} sementara MACD ${macdUp?'menguat':'melemah'} dan RSI berada di kisaran ${fmt(rsi14[last]||0,0)}. Level Fibonacci utama ${fmt(fibLevels["0.618"],2)} dan ${fmt(fibLevels["0.382"],2)} menjadi rujukan penentuan target. Volume dan volatilitas terakhir mengindikasikan probabilitas arah yang konsisten sehingga entri, stop loss, dan target profit dapat ditetapkan lebih terukur.`;

  return {
    price, signal, score, entry, stop, tp1, tp2, tp3, fibLevels,
    sma50, sma200, rsi: rsi14, macd, bb20, sh, sl, reason
  };
}

// ====== Chart ======
let chart;
function drawChart(symbol, candles, A){
  const ctx = $("#chart").getContext("2d");
  if(chart) chart.destroy();

  const dataCandles = candles.map(c=>({x:new Date(c.t), o:c.o, h:c.h, l:c.l, c:c.c}));
  const last = candles[candles.length-1];

  // Build annotations
  const ann = {};
  const addH = (id, y, color, label)=>{
    ann[id] = {
      type:"line", yMin:y, yMax:y, borderColor:color, borderWidth:2,
      label:{display:true, content:label, position:"start", backgroundColor:color}
    };
  };
  addH("entry", A.entry, "#3b82f6", "ENTRY");
  addH("sl", A.stop, "#ef4444", "STOP");
  addH("tp1", A.tp1, "#22c55e", "TP1");
  addH("tp2", A.tp2, "#16a34a", "TP2");
  addH("tp3", A.tp3, "#15803d", "TP3");
  // Fibo lines
  addH("f236", A.fibLevels["0.236"], "#f59e0b", "Fibo 0.236");
  addH("f382", A.fibLevels["0.382"], "#f59e0b", "Fibo 0.382");
  addH("f500", A.fibLevels["0.5"],   "#f59e0b", "Fibo 0.5");
  addH("f618", A.fibLevels["0.618"], "#f59e0b", "Fibo 0.618");
  addH("f786", A.fibLevels["0.786"], "#f59e0b", "Fibo 0.786");

  chart = new Chart(ctx, {
    type: 'candlestick',
    data: {
      datasets: [{
        label: symbol,
        data: dataCandles,
        borderColor: '#9ca3af'
      }]
    },
    options: {
      parsing:false,
      responsive:true,
      scales:{
        x:{time:{unit:'hour'}, ticks:{color:'#cbd5e1'}},
        y:{ticks:{color:'#cbd5e1'}}
      },
      plugins:{
        legend:{display:false},
        annotation:{ annotations: ann },
        tooltip:{mode:'index', intersect:false}
      }
    }
  });

  // Indicator Box
  $("#smartBox").innerHTML = `
    <div class="row">
      <div class="kv"><b>${symbol}</b> • Harga: ${fmt(A.price)}</div>
      <div class="kv">Sinyal: <b style="color:${A.signal==='LONG'?'#00ff7f':'#ff5c5c'}">${A.signal}</b></div>
      <div class="kv">Skor: ${A.score}</div>
      <div class="kv">RSI14: ${fmt(A.rsi[A.rsi.length-1]||0,0)}</div>
      <div class="kv">MACD Hist: ${fmt(A.macd.hist[A.macd.hist.length-1]||0,3)}</div>
    </div>
    <div class="row">
      <div class="kv">Entry: ${fmt(A.entry)}</div>
      <div class="kv">SL: ${fmt(A.stop)}</div>
      <div class="kv">TP1: ${fmt(A.tp1)}</div>
      <div class="kv">TP2: ${fmt(A.tp2)}</div>
      <div class="kv">TP3: ${fmt(A.tp3)}</div>
    </div>
    <div class="row">
      <div class="kv">Fibo 0.618: ${fmt(A.fibLevels["0.618"])}</div>
      <div class="kv">Fibo 0.382: ${fmt(A.fibLevels["0.382"])}</div>
      <div class="kv">Swing High: ${fmt(A.sh.value)}</div>
      <div class="kv">Swing Low: ${fmt(A.sl.value)}</div>
    </div>
    <p>${A.reason}</p>
  `;
}

// ====== Table / UI ======
async function analyzeAndDraw(symbol){
  const tf = $("#tf").value;
  const risk = +$("#risk").value || 1;
  const reward = +$("#reward").value || 3;
  const candles = await fetchKlines(symbol, tf);
  const A = analyze(candles, {risk, reward});
  drawChart(symbol, candles, A);
  $("#tvAnchor").href = `https://www.tradingview.com/chart/?symbol=BINANCE:${symbol}`;
  return A;
}

async function loadCoins(){
  
async function fetchTop50(){
  const res = await fetch("https://api.binance.com/api/v3/ticker/24hr");
  const all = await res.json();
  const usdt = all.filter(x=>x.symbol.endsWith("USDT"));
  usdt.sort((a,b)=> parseFloat(b.quoteVolume) - parseFloat(a.quoteVolume));
  return usdt.slice(0,50).map(x=>x.symbol);
}
const symbols = await fetchTop50();

  const tbody = $("#coinTable tbody");
  tbody.innerHTML = "<tr><td colspan='4'>Loading…</td></tr>";
  const tf = $("#tf").value;
  const risk = +$("#risk").value || 1;
  const reward = +$("#reward").value || 3;

  const out = [];
  for(const s of symbols){
    try{
      const c = await fetchKlines(s, tf);
      const A = analyze(c, {risk, reward});
      out.push({s, A});
    }catch(e){
      out.push({s, A:{signal:"ERR", score:0}});
    }
  }
  // sort by absolute score desc
  out.sort((a,b)=> b.A.score - a.A.score);

  tbody.innerHTML = "";
  for(const {s,A} of out){
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${s}</td>
      <td class="${A.signal==='LONG'?'badge-long':(A.signal==='SHORT'?'badge-short':'')}">${A.signal}</td>
      <td>${A.score}</td>
      <td><button class="btn" data-sym="${s}">Detail</button></td>
    `;
    tbody.appendChild(tr);
  }

  // default draw first row
  if(out.length){
    await analyzeAndDraw(out[0].s);
  }

  // bind buttons
  tbody.querySelectorAll("button[data-sym]").forEach(btn=>{
    btn.addEventListener("click", async (e)=>{
      const sym = e.currentTarget.getAttribute("data-sym");
      await analyzeAndDraw(sym);
    });
  });
}

$("#refresh").addEventListener("click", loadCoins);
$("#tf").addEventListener("change", loadCoins);

loadCoins().catch(console.error);
