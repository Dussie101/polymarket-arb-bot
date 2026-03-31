import * as fs from "fs";
import * as path from "path";
import { PaperTrade } from "./models";

const TRADES_FILE = path.join(__dirname, "..", "paper_trades.json");

export function loadTrades(): PaperTrade[] {
  try {
    if (fs.existsSync(TRADES_FILE)) {
      const data = fs.readFileSync(TRADES_FILE, "utf-8");
      return JSON.parse(data);
    }
  } catch {
    console.error("[TRADES] Could not load trades, starting fresh");
  }
  return [];
}

export function saveTrades(trades: PaperTrade[]): void {
  fs.writeFileSync(TRADES_FILE, JSON.stringify(trades, null, 2));
}

export function addTrade(trade: PaperTrade): void {
  const trades = loadTrades();
  trades.push(trade);
  saveTrades(trades);
}

export function getTradeById(id: string): PaperTrade | undefined {
  return loadTrades().find(t => t.id === id);
}

export function updateTrade(id: string, updates: Partial<PaperTrade>): boolean {
  const trades = loadTrades();
  const idx = trades.findIndex(t => t.id === id);
  if (idx === -1) return false;
  trades[idx] = { ...trades[idx], ...updates };
  saveTrades(trades);
  return true;
}

export function getStats(): {
  const trades = loadTrades();
  const open = trades.filter(t => t.status === "open");
  const closed = trades.filter(t => t.status !== "open");
  
  const wins = closed.filter(t => t.status === "won");
  const losses = closed.filter(t => t.status === "lost");
  const expired = closed.filter(t => t.status === "expired");

  const totalPnl = closed.reduce((sum, t) => sum + (t.actualPnl || 0), 0);
  const avgGap = closed.length > 0
    ? closed.reduce((sum, t) => sum + t.gap, 0) / closed.length
    : 0;

  return {
    totalTrades: trades.length,
    openTrades: open.length,
    closedTrades: closed.length,
    wins: wins.length,
    losses: losses.length,
    expired: expired.length,
    winRate: closed.length > 0 ? (wins.length / closed.length * 100).toFixed(1) : "N/A",
    totalPnl: totalPnl.toFixed(2),
    avgGap: avgGap.toFixed(4),
    totalGapCaptured: closed.reduce((sum, t) => sum + t.gap, 0).toFixed(2),
    bestTrade: closed.length > 0 ? Math.max(...closed.map(t => t.actualPnl || 0)).toFixed(2) : "N/A",
    worstTrade: closed.length > 0 ? Math.min(...closed.map(t => t.actualPnl || 0)).toFixed(2) : "N/A",
  };
}
