import { Config } from "./config";
import { filterMarkets, fetchMarkets, getMarketPrice, getFeeRate } from "./api";
import { PaperTrade } from "./models";
import { addTrade, getTradeById, updateTrade, getStats } from "./store";

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

async function scanMarkets(config: Config): Promise<void> {
  console.log(`[${new Date().toISOString()}] Scanning markets...`);

  const { markets } = await fetchMarkets();
  console.log(`[SCAN] Fetched ${markets.length} total markets`);

  const filtered = filterMarkets(markets, config);
  console.log(`[SCAN] ${filtered.length} markets after filtering (types: ${config.marketTypes.join(", ")})`);

  let opportunitiesFound = 0;

  for (const market of filtered) {
    const prices = await getMarketPrice(market);
    if (!prices) continue;
    if (prices.yesPrice === 0 || prices.noPrice === 0) continue;

    // Check if sum is below our threshold
    if (prices.sum >= config.minGap) continue;

    // Get fee rate for this market
    const feeRate = await getFeeRate(market.tokens[0].tokenID);
    const feeMultiplier = 1 - (feeRate / 10000);

    // Calculate profit: buy $1 of each side, receive $1 when one resolves
    // Cost: yesPrice + noPrice
    // Revenue: $1.00 (one side pays out)
    // Profit: 1.00 - (yesPrice + noPrice)
    // After fees: profit * feeMultiplier (fees on winning side)
    const rawProfit = 1.00 - prices.sum;
    const profitAfterFees = rawProfit * feeMultiplier;

    // Calculate trade size based on max trade size
    const costPerUnit = prices.yesPrice + prices.noPrice;
    const maxShares = Math.floor(config.maxTradeSize / costPerUnit);
    const shares = Math.max(1, maxShares);
    const tradeCost = shares * costPerUnit;
    const expectedProfit = shares * profitAfterFees;

    if (expectedProfit < config.minProfit) {
      continue;
    }

    opportunitiesFound++;

    // Check if we already have an open trade for this market
    const existingTrades = await import("./store").then(m => {
      const trades = m.loadTrades();
      return trades.filter(t => t.marketId === market.conditionId && t.status === "open");
    });

    if (existingTrades.length > 0) {
      continue; // Already trading this market
    }

    console.log(`🎯 ARB FOUND: "${market.question}"`);
    console.log(`   YES ask: $${prices.yesPrice.toFixed(3)} | NO ask: $${prices.noPrice.toFixed(3)} | Sum: $${prices.sum.toFixed(4)}`);
    console.log(`   Gap: ${(prices.sum * 100).toFixed(2)}¢ | Fee: ${feeRate}bps | Profit/share: $${profitAfterFees.toFixed(4)}`);
    console.log(`   Shares: ${shares} | Cost: $${tradeCost.toFixed(2)} | Expected profit: $${expectedProfit.toFixed(2)}`);

    const trade: PaperTrade = {
      id: generateId(),
      timestamp: new Date().toISOString(),
      marketId: market.conditionId,
      question: market.question,
      yesAsk: prices.yesPrice,
      noAsk: prices.noPrice,
      sum: prices.sum,
      gap: prices.sum,
      profitAfterFees: expectedProfit,
      feeRate,
      status: "open",
      outcome: undefined,
      winningSide: undefined,
      payout: undefined,
      actualPnl: undefined,
      shares,
      costPerUnit,
    };

    if (config.live) {
      console.log("   [LIVE MODE] Would place real orders here");
    } else {
      addTrade(trade);
      console.log("   [PAPER] Trade logged");
    }
  }

  if (opportunitiesFound === 0) {
    console.log(`[SCAN] No opportunities found (minimum gap: $${config.minGap})`);
  } else {
    console.log(`[SCAN] Found ${opportunitiesFound} opportunities`);
  }
}

async function checkOpenTrades(): Promise<void> {
  const store = await import("./store");
  const trades = store.loadTrades();
  const open = trades.filter(t => t.status === "open");

  if (open.length === 0) return;

  console.log(`[CHECK] Checking ${open.length} open trades...`);

  for (const trade of open) {
    try {
      const res = await fetch(`https://gamma-api.polymarket.com/markets/${trade.marketId}`);
      if (!res.ok) continue;
      const market = await res.json();

      // Check if market has resolved
      const resolvedOutcome = market.resolvedOutcome || market.outcome;
      if (resolvedOutcome) {
        // Market resolved — determine result
        const yesWon = resolvedOutcome === trade.question || 
                        resolvedOutcome.toLowerCase().includes("yes") ||
                        resolvedOutcome.toLowerCase().includes(trade.question.split(" ")[0]?.toLowerCase());

        // Better check: look at token prices
        const prices = await getMarketPrice(market);
        if (!prices) continue;

        if (prices.yesPrice >= 1.0 && prices.noPrice <= 0.01) {
          // YES won
          const payout = trade.shares * 1.0;
          const feeCost = payout * (trade.feeRate / 10000);
          const actualPnl = payout - trade.shares * trade.costPerUnit - feeCost;
          
          updateTrade(trade.id, {
            status: "won",
            outcome: "YES",
            winningSide: "YES",
            payout,
            actualPnl,
          });
          console.log(`✅ WON: "${trade.question.substring(0, 60)}" — YES won | Payout: $${payout.toFixed(2)} | PnL: $${actualPnl.toFixed(2)}`);
        } else if (prices.noPrice >= 1.0 && prices.yesPrice <= 0.01) {
          // NO won
          const payout = trade.shares * 1.0;
          const feeCost = payout * (trade.feeRate / 10000);
          const actualPnl = payout - trade.shares * trade.costPerUnit - feeCost;
          
          updateTrade(trade.id, {
            status: "won",
            outcome: "NO",
            winningSide: "NO",
            payout,
            actualPnl,
          });
          console.log(`✅ WON: "${trade.question.substring(0, 60)}" — NO won | Payout: $${payout.toFixed(2)} | PnL: $${actualPnl.toFixed(2)}`);
        } else {
          // Market still active, check if expired
          const endDate = new Date(market.endDate || "");
          if (endDate < new Date()) {
            // Expired — sell back at current prices
            const bestPrice = Math.max(prices.yesPrice, prices.noPrice);
            const sellValue = trade.shares * bestPrice;
            const feeCost = sellValue * (trade.feeRate / 10000);
            const actualPnl = sellValue - trade.shares * trade.costPerUnit - feeCost;

            updateTrade(trade.id, {
              status: "expired",
              outcome: "expired",
              actualPnl,
            });
            console.log(`⏰ EXPIRED: "${trade.question.substring(0, 60)}" | PnL: $${actualPnl.toFixed(2)}`);
          }
        }
      } else {
        // Check if expired
        const endDate = new Date(market.endDate || "");
        if (endDate < new Date()) {
          // Calculate what we'd get back at current prices
          const bestPrice = Math.max(prices.yesPrice, prices.noPrice);
          const sellValue = trade.shares * bestPrice;
          const feeCost = sellValue * (trade.feeRate / 10000);
          const actualPnl = sellValue - trade.shares * trade.costPerUnit - feeCost;

          if (actualPnl < -trade.shares * trade.costPerUnit * 0.5) {
            // Too much loss, let it ride or cut
            console.log(`⚠️ SOFT: "${trade.question.substring(0, 60)}" | Current PnL: $${actualPnl.toFixed(2)} (holding)`);
          } else {
            updateTrade(trade.id, {
              status: "expired",
              outcome: "expired",
              actualPnl,
            });
            console.log(`⏰ EXPIRED: "${trade.question.substring(0, 60)}" | PnL: $${actualPnl.toFixed(2)}`);
          }
        }
      }
    } catch (e) {
      console.error(`[ERROR] Failed to check trade ${trade.id}: ${(e as Error).message}`);
    }
  }

  // Print stats
  const stats = store.getStats();
  if (stats.closedTrades > 0) {
    console.log(`\n📊 STATS: ${stats.closedTrades} closed | Win rate: ${stats.winRate}% | Total PnL: $${stats.totalPnl}`);
    console.log(`   Avg gap: ${stats.avgGap}¢ | Best: $${stats.bestTrade} | Worst: $${stats.worstTrade}`);
  }
}

async function main(): Promise<void> {
  console.log("=".repeat(60));
  console.log("🦡 Polymarket Sum-to-One Arbitrage Bot");
  console.log("=".repeat(60));

  const config = require("./config").loadConfig();

  console.log(`\nConfig:`);
  console.log(`  Mode: ${config.live ? "🔴 LIVE" : "📝 PAPER"}`);
  console.log(`  Min gap: $${config.minGap} (need YES+NO < this)`);
  console.log(`  Min profit: $${config.minProfit}`);
  console.log(`  Max trade: $${config.maxTradeSize}`);
  console.log(`  Market types: ${config.marketTypes.join(", ")}`);
  console.log(`  Check interval: ${config.checkInterval / 1000}s\n`);

  // Initial scan
  await scanMarkets(config);
  await checkOpenTrades();

  // Main loop
  setInterval(async () => {
    try {
      await scanMarkets(config);
      await checkOpenTrades();
    } catch (e) {
      console.error(`[ERROR] Scan failed: ${(e as Error).message}`);
    }
  }, config.checkInterval);

  console.log(`\n⏰ Watching for opportunities every ${config.checkInterval / 1000}s...`);
}

main().catch(e => {
  console.error("Fatal error:", e.message);
  process.exit(1);
});
