const CHAINS = [
  { id: "core", name: "Core", type: "EVM", chainId: 1116, symbol: "CORE", rpc: "https://rpc.coredao.org", explorer: "https://scan.coredao.org", enabled: true },
  { id: "ethereum", name: "Ethereum", type: "EVM", chainId: 1, symbol: "ETH", rpc: "https://ethereum-rpc.publicnode.com", explorer: "https://etherscan.io", enabled: true },
  { id: "bsc", name: "BNB Smart Chain", type: "EVM", chainId: 56, symbol: "BNB", rpc: "https://bsc-rpc.publicnode.com", explorer: "https://bscscan.com", enabled: true },
  { id: "polygon", name: "Polygon", type: "EVM", chainId: 137, symbol: "POL", rpc: "https://polygon-bor-rpc.publicnode.com", explorer: "https://polygonscan.com", enabled: true },
  { id: "arbitrum", name: "Arbitrum One", type: "EVM", chainId: 42161, symbol: "ETH", rpc: "https://arbitrum-one-rpc.publicnode.com", explorer: "https://arbiscan.io", enabled: true },
  { id: "optimism", name: "Optimism", type: "EVM", chainId: 10, symbol: "ETH", rpc: "https://optimism-rpc.publicnode.com", explorer: "https://optimistic.etherscan.io", enabled: true },
  { id: "base", name: "Base", type: "EVM", chainId: 8453, symbol: "ETH", rpc: "https://base-rpc.publicnode.com", explorer: "https://basescan.org", enabled: true },
  { id: "avalanche", name: "Avalanche", type: "EVM", chainId: 43114, symbol: "AVAX", rpc: "https://avalanche-c-chain-rpc.publicnode.com", explorer: "https://snowtrace.io", enabled: true },
  { id: "solana", name: "Solana", type: "SOLANA", chainId: null, symbol: "SOL", rpc: "https://api.mainnet-beta.solana.com", explorer: "https://explorer.solana.com", enabled: true }
];

const QUOTER_V2 = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e";

const QUOTER_ABI = [
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) external returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)"
];

const ERC20_ABI = [
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)"
];

async function checkChain(chain) {
  const start = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const payload = chain.type === "SOLANA"
      ? { jsonrpc: "2.0", id: 1, method: "getSlot", params: [] }
      : { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] };

    const response = await fetch(chain.rpc, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);

    const data = await response.json();

    if (data.error || data.result == null) {
      throw new Error(data.error?.message || "Invalid RPC response");
    }

    return {
      id: chain.id,
      name: chain.name,
      status: "online",
      blockNumber: chain.type === "SOLANA"
        ? Number(data.result)
        : parseInt(data.result, 16),
      responseTime: Date.now() - start,
      error: null
    };
  } catch (error) {
    return {
      id: chain.id,
      name: chain.name,
      status: "offline",
      blockNumber: null,
      responseTime: Date.now() - start,
      error: error.name === "AbortError"
        ? "RPC request timed out"
        : error.message
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function getEthereumQuote(req, res) {
  const { chain, tokenIn, tokenOut, amountIn } = req.query;

  if (!chain || !tokenIn || !tokenOut || !amountIn) {
    return res.status(400).json({
      success: false,
      message: "Required: chain, tokenIn, tokenOut and amountIn"
    });
  }

  if (String(chain).toLowerCase() !== "ethereum") {
    return res.status(400).json({
      success: false,
      message: "The first quote engine currently supports Ethereum only. Other networks will be added through verified DEX adapters.",
      requestedChain: chain
    });
  }

  try {
    const { ethers } = await import("ethers");

    if (!ethers.isAddress(tokenIn) || !ethers.isAddress(tokenOut)) {
      return res.status(400).json({
        success: false,
        message: "Invalid token address"
      });
    }

    if (tokenIn.toLowerCase() === tokenOut.toLowerCase()) {
      return res.status(400).json({
        success: false,
        message: "Input and output tokens must be different"
      });
    }

    if (!/^\d+(\.\d+)?$/.test(String(amountIn)) ||
        !Number.isFinite(Number(amountIn)) ||
        Number(amountIn) <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid input amount"
      });
    }

    const ethereum = CHAINS.find(c => c.id === "ethereum");
    const provider = new ethers.JsonRpcProvider(ethereum.rpc);

    const inputToken = new ethers.Contract(
      tokenIn,
      ERC20_ABI,
      provider
    );

    const outputToken = new ethers.Contract(
      tokenOut,
      ERC20_ABI,
      provider
    );

    const [inputDecimals, outputDecimals, inputSymbol, outputSymbol] =
      await Promise.all([
        inputToken.decimals(),
        outputToken.decimals(),
        inputToken.symbol(),
        outputToken.symbol()
      ]);

    const amount = ethers.parseUnits(
      String(amountIn),
      Number(inputDecimals)
    );

    const quoter = new ethers.Contract(
      QUOTER_V2,
      QUOTER_ABI,
      provider
    );

    const feeTiers = [500, 3000, 10000];
    const quotes = [];

    for (const fee of feeTiers) {
      try {
        const result = await quoter.quoteExactInputSingle.staticCall({
          tokenIn,
          tokenOut,
          amountIn: amount,
          fee,
          sqrtPriceLimitX96: 0
        });

        if (result.amountOut > 0n) {
          quotes.push({
            dex: "Uniswap V3",
            fee,
            feePercent: fee / 10000,
            amountOut: ethers.formatUnits(
              result.amountOut,
              Number(outputDecimals)
            ),
            amountOutRaw: result.amountOut.toString(),
            gasEstimate: result.gasEstimate.toString(),
            initializedTicksCrossed:
              Number(result.initializedTicksCrossed)
          });
        }
      } catch (error) {
        // A fee tier without a usable pool is skipped.
      }
    }

    if (quotes.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No usable Uniswap V3 pool found for this token pair",
        chain: "ethereum"
      });
    }

    quotes.sort((a, b) => {
      const amountA = BigInt(a.amountOutRaw);
      const amountB = BigInt(b.amountOutRaw);
      return amountA > amountB ? -1 : amountA < amountB ? 1 : 0;
    });

    return res.status(200).json({
      success: true,
      service: "JIBAD Swap Quote Engine",
      chain: "Ethereum",
      chainId: 1,
      dex: "Uniswap V3",
      tokenIn: {
        address: tokenIn,
        symbol: inputSymbol,
        decimals: Number(inputDecimals)
      },
      tokenOut: {
        address: tokenOut,
        symbol: outputSymbol,
        decimals: Number(outputDecimals)
      },
      amountIn: String(amountIn),
      bestQuote: quotes[0],
      alternativeQuotes: quotes.slice(1),
      quoteCount: quotes.length,
      execution: false,
      note: "Indicative on-chain quote only. No transaction has been executed.",
      quotedAt: new Date().toISOString()
    });

  } catch (error) {
    console.error("JIBAD quote error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to obtain swap quote",
      error: error.shortMessage || error.message
    });
  }
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Content-Type", "application/json");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  const route = String(req.query.route || "chains");

  if (route === "chains") {
    const requestedChain = req.query.chain;

    if (requestedChain) {
      const chain = CHAINS.find(
        item => item.id === String(requestedChain).toLowerCase()
      );

      if (!chain || !chain.enabled) {
        return res.status(404).json({
          success: false,
          message: "Blockchain not found or disabled"
        });
      }

      return res.status(200).json({
        success: true,
        chain
      });
    }

    return res.status(200).json({
      success: true,
      service: "JIBAD Multi-Chain API",
      version: "1.1.0",
      totalChains: CHAINS.filter(c => c.enabled).length,
      chains: CHAINS.filter(c => c.enabled)
    });
  }

  if (route === "chain-health") {
    const results = await Promise.all(CHAINS.map(checkChain));
    const online = results.filter(c => c.status === "online").length;

    return res.status(200).json({
      success: true,
      service: "JIBAD Multi-Chain Health API",
      totalChains: results.length,
      online,
      offline: results.length - online,
      checkedAt: new Date().toISOString(),
      chains: results
    });
  }

  if (route === "quote") {
    return getEthereumQuote(req, res);
  }

  return res.status(404).json({
    success: false,
    message: "API route not found"
  });
};
