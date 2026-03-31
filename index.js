// Polymarket Sum-to-One Arbitrage Bot (Paper Trading)
// No compilation needed - runs directly with Node.js

require("dotenv").config();

const CLOB_URL = "https://clob.polymarket.com";
const CLOB_MARKETS = "https://clob.polymarket/markets";
const TRADES_FILE = "./paper_trades.json";
const fs = require("fs");

// ==============================
// CONFIG
// ==============================
const CONFIG = {
  minGap: parseFloat(process.env.MIN_GAP || "0.95"),
  minProfit: parseFloat(process.env.MIN_PROFIT || "0.01"),
  maxTradeSize: parseFloat(process.env.MAX_TRADE_SIZE || "50"),
  checkInterval: parseInt(process.env.CHECK_INTERVAL || "60000"),
  live: process.env.LIVE === "true",
};

// Markets to avoid (high fees, low edge)
const AVOID_KEYWORDS = ["up-or-down", "5m", "15m", "1h", "minute", "binary"];

// ==============================
// TRADES STORE
// ==============================
function loadTrades() {
  try {
    if (fs.existsSync(TRADES_FILE)) {
      return JSON.parse(fs.readFileSync(TRADES_FILE, "utf-8"));
    }
  } catch {}
  return [];
}

function saveTrades(trades) {
  fs.writeFileSync(TRADES_FILE, JSON.stringify(trades, null, 2));
}

// ==============================
// API FUNCTIONS
// ==============================
async function fetchMarkets(nextCursor = "") {
  try {
    let url = CLOB_MARKETS + "?closed=false&limit=100";
    if (nextCursor) url += `&next_cursor=${encodeURIComponent(nextCursor)}`;
    
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Status ${res.status}`);
    const data = await res.json();
    
    if (Array.isArray(data)) return { markets: data, nextCursor: "" };
    if (data.data) return { markets: data.data, nextCursor: data.next_cursor || "" };
    return { markets: [], nextCursor: "" };
  } catch (e) {
    console.error(`[API] Fetch failed: ${e.message}`);
    return { markets: [], nextCursor: "" };
  }
}

function filterMarkets(markets) {
  return markets.filter(m => {
    const q = (m.question || "").toLowerCase();
    const slug = (m.slug || "").toLowerCase();
    const endDate = m.endDate || m.end_date_iso || "";

    // Skip closed/expired
    if (m.closed || m.active === false) return false;
    if (endDate && new Date(endDate) < new Date()) return false;

    // Skip high-fee short-term markets
    for (const kw of AVOID_KEYWORDS) {
      if (q.includes(kw) || slug.includes(kw)) return false;
    }

    // Must have 2 outcomes (binary market)
    const outcomes = m.outcomes || [];
    if (outcomes.length !== 2) return false;

    // Must have clob token IDs
    const tokens = m.clobTokenIds || [];
    if (!tokens || tokens.length < 2) return false;

    return true;
  });
}

async function getOrderbook(tokenId) {
  try {
    const res = await fetch(`${CLOB_URL}/book?token_id=${encodeURIComponent(tokenId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return { bids: data.bids || [], asks: data.asks || [] };
  } catch {
    return null;
  }
}

async function getFeeRate(tokenId) {
  try {
    const res = await fetch(`${CLOB_URL}/fee-rate?token_id=${encodeURIComponent(tokenId)}`);
    if (!res.ok) return 200;
    const data = await res.json();
    if (data.fee_rate_bps) return parseInt(String(data.fee_rate_bps), 10);
    if (data.base_fee !== undefined) {
      const bf = Number(data.base_fee);
      return bf > 100 ? bf : Math.round(bf * 10000);
    }
    return 200;
  } catch {
    return 200;
  }
}

async function getMarketPrice(market) {
  const clobIds = market.clobTokenIds || [];
  if (clobIds.length < 2) return null;

  const yesBook = await getOrderbook(clobIds[0]);
  const noBook = await getOrderbook(clobIds[1]);
  const yesAsk = yesBook && yesBook.asks && yesBook.asks.length > 0 ? parseFloat(yesBook.asks[0].price) : 0;
  const noAsk = noBook && noBook.asks && noBook.asks.length > 0 ? parseFloat(noBook.asks[0].price) : 0;
  if (yesAsk === 0 && noAsk === 0) return null;
  return { yesPrice: yesAsk, noPrice: noAsk, sum: yesAsk + noAsk };
}

// ==============================
// MAIN LOGIC
// ==============================
function genId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

async function scanMarkets() {
  const now = new Date().toISOString().substr(11, 8);
  console.log(`[${now}] Scanning markets...`);

  let allMarkets = [];
  let cursor = "";
  let pages = 0;

  // Fetch multiple pages
  while (pages < 3) { // 3 pages = 300 markets
    const { markets, nextCursor } = await fetchMarkets(cursor);
    allMarkets = allMarkets.concat(markets);
    if (!nextCursor || markets.length === 0) break;
    cursor = nextCursor;
    pages++;
  }

  const filtered = filterMarkets(allMarkets);
  console.log(`[SCAN] ${allMarkets.length} fetched, ${filtered.length} active`);

  let found = 0;
  let checked = 0;

  for (const market of filtered) {
    checked++;

    try {
      const prices = await getMarketPrice(market);
      if (!prices || prices.yesPrice === 0 || prices.noPrice === 0) continue;
      if (prices.sum >= CONFIG.minGap) continue;

      const feeRate = await getFeeRate(market.clobTokenIds[0]);
      const feeMult = 1 - (feeRate / 10000);
      const rawProfit = 1.00 - prices.sum;
      const profitPerShare = rawProfit * feeMult;

      const costPerUnit = prices.yesPrice + prices.noPrice;
      const maxShares = Math.max(1, Math.floor(CONFIG.maxTradeSize / costPerUnit));
      const expectedProfit = maxShares * profitPerShare;

      if (expectedProfit < CONFIG.minProfit) continue;

      // Check already open
      const trades = loadTrades();
      if (trades.some(t => t.marketId === market.conditionId && t.status === "open")) continue;

      found++;
      const feePct = (feeRate / 100).toFixed(1);

      console.log(`\n🎯 #${found}: "${market.question.substring(0, 70)}"`);
      console.log(`   YES: $${prices.yesPrice.toFixed(3)} | NO: $${prices.noPrice.toFixed(3)} | Sum: $${prices.sum.toFixed(4)} | Gap: $${rawProfit.toFixed(4)}`);
      console.log(`   Fee: ${feePct}% | Profit/share: $${profitPerShare.toFixed(4)} | Shares: ${maxShares}`);
      console.log(`   Cost: $${(maxShares * costPerUnit).toFixed(2)} | Expected: +$${expectedProfit.toFixed(2)} | Fee: -$${(maxShares * feeRate / 10000).toFixed(2)}`);

      if (CONFIG.live) {
        console.log("   [LIVE] Would place real orders");
      } else {
        const trades = loadTrades();
        trades.push({
          id: genId(),
          timestamp: new Date().toISOString(),
          marketId: market.conditionId,
          question: market.question,
          yesAsk: prices.yesPrice,
          noAsk: prices.noPrice,
          sum: prices.sum,
          gap: rawProfit,
          profitAfterFees: expectedProfit,
          feeRate,
          shares: maxShares,
          costPerUnit,
          status: "open",
        });
        saveTrades(trades);
        console.log("   [PAPER] Logged ✅");
      }
    } catch (e) {
      // Silent fail for individual markets
    }
  }

  console.log(`\n[SCAN] Checked ${checked}/${filtered.length} | Found ${found} opportunities`);
}

async function checkOpenTrades() {
  const trades = loadTrades();
  const open = trades.filter(t => t.status === "open");
  if (open.length === 0) return;

  console.log(`\n[CHECK] ${open.length} open trades...`);

  for (const trade of open) {
    try {
      // Check current prices via orderbook
      const res = await fetch(`${CLOB_MARKETS}?closed=false&limit=500`);
      const data = await res.json();
      const allMarkets = Array.isArray(data) ? data : (data.data || []);
      const market = allMarkets.find(m => m.conditionId === trade.marketId);
      
      if (!market) continue;
      
      const prices = await getMarketPrice(market);
      if (!prices) continue;

      const endDate = market.endDate || market.end_date_iso || "";
      const expired = endDate && new Date(endDate) < new Date();

      if (expired) {
        // Sell back at current prices
        const bestPrice = Math.max(prices.yesPrice, prices.noPrice);
        const sellValue = trade.shares * bestPrice;
        const feeCost = sellValue * (trade.feeRate / 10000);
        const pnl = sellValue - trade.shares * trade.costPerUnit - feeCost;

        const trades2 = loadTrades();
        const idx = trades2.findIndex(t => t.id === trade.id);
        if (idx !== -1) {
          trades2[idx].status = "expired";
          trades2[idx].actualPnl = pnl;
          saveTrades(trades2);
        }
        console.log(`⏰ EXPIRED: "${trade.question.substring(0, 55)}" | Best: $${bestPrice.toFixed(3)} | PnL: $${pnl.toFixed(2)}`);
      } else {
        // Check if resolved
        if (prices.yesPrice >= 0.99 && prices.noPrice <= 0.01) {
          // YES won
          const payout = trade.shares;
          const feeCost = payout * (trade.feeRate / 10000);
          const pnl = payout - trade.shares * trade.costPerUnit - feeCost;
          const trades2 = loadTrades();
          const idx = trades2.findIndex(t => t.id === trade.id);
          if (idx !== -1) {
            trades2[idx].status = "won";
            trades2[idx].winningSide = "YES";
            trades2[idx].payout = payout;
            trades2[idx].actualPnl = pnl;
            saveTrades(trades2);
          }
          console.log(`✅ WON: "${trade.question.substring(0, 55)}" | YES | PnL: $${pnl.toFixed(2)}`);
        } else if (prices.noPrice >= 0.99 && prices.yesPrice <= 0.01) {
          // NO won
          const payout = trade.shares;
          const feeCost = payout * (trade.feeRate / 10000);
          const pnl = payout - trade.shares * trade.costPerUnit - feeCost;
          const trades2 = loadTrades();
          const idx = trades2.findIndex(t => t.id === trade.id);
          if (idx !== -1) {
            trades2[idx].status = "won";
            trades2[idx].winningSide = "NO";
            trades2[idx].payout = payout;
            trades2[idx].actualPnl = pnl;
            saveTrades(trades2);
          }
          console.log(`✅ WON: "${trade.question.substring(0, 55)}" | NO | PnL: $${pnl.toFixed(2)}`);
        }
      }
    } catch (e) {
      // Silent fail
    }
  }
}

function printStats() {
  const trades = loadTrades();
  const closed = trades.filter(t => t.status !== "open");
  const wins = closed.filter(t => t.status === "won");
  const expired = closed.filter(t => t.status === "expired");
  const lost = closed.filter(t => (t.status === "expired" && (t.actualPnl || 0) < 0));

  if (closed.length === 0) return;

  const totalPnl = closed.reduce((s, t) => s + (t.actualPnl || 0), 0);
  const winsCount = wins.length;

  console.log(`\n📊 PAPER STATS: ${closed.length} closed | ${winsCount} won | ${expired.length} expired | PnL: $${totalPnl.toFixed(2)}`);
  if (winsCount > 0 || expired.length > 0) {
    const avgProfit = closed.reduce((s, t) => s + (t.actualPnl || 0), 0) / closed.length;
    console.log(`   Avg PnL/trade: $${avgProfit.toFixed(3)}`);
  }
}

// ==============================
// START
// ==============================
async function main() {
  console.log("=".repeat(60));
  console.log("🦡 Polymarket Sum-to-One Arbitrage Bot");
  console.log("=".repeat(60));
  console.log(`\n  Mode: ${CONFIG.live ? "🔴 LIVE" : "📝 PAPER TRADING"}`);
  console.log(`  Min gap: $${CONFIG.minGap} | Min profit: $${CONFIG.minProfit}`);
  console.log(`  Max trade: $${CONFIG.maxTradeSize}`);
  console.log(`  Interval: ${CONFIG.checkInterval / 1000}s`);
  console.log(`  Avoid: ${AVOID_KEYWORDS.join(", ")}\n`);

  await scanMarkets();
  await checkOpenTrades();
  printStats();

  setInterval(async () => {
    try {
      await scanMarkets();
      await checkOpenTrades();
    } catch (e) {
      console.error(`[ERROR] ${e.message}`);
    }
  }, CONFIG.checkInterval);

  console.log(`\n⏰ Watching every ${CONFIG.checkInterval / 1000}s...`);
}

main().catch(e => {
  console.error("Fatal:", e.message);
  process.exit(1);
});
