const config = require("./cngn-config");

const RPC_URL = "https://bsc-dataseed.binance.org/";

async function rpc(method, params = []) {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params
    })
  });

  if (!response.ok) {
    throw new Error("BNB Chain RPC request failed");
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(data.error.message || "Blockchain error");
  }

  return data.result;
}

function decodeString(hex) {
  const data = hex.slice(2);

  if (!data) return "";

  // Standard ABI dynamic string
  if (data.length >= 128) {
    const offset = parseInt(data.slice(0, 64), 16) * 2;
    const length = parseInt(
      data.slice(offset, offset + 64),
      16
    );

    const value = data.slice(
      offset + 64,
      offset + 64 + length * 2
    );

    return Buffer.from(value, "hex").toString("utf8");
  }

  // bytes32 fallback
  return Buffer.from(data, "hex")
    .toString("utf8")
    .replace(/\0/g, "");
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  try {
    const address = config.contractAddress;

    const [chainId, decimals, symbol, name] =
      await Promise.all([
        rpc("eth_chainId"),
        rpc("eth_call", [
          { to: address, data: "0x313ce567" },
          "latest"
        ]),
        rpc("eth_call", [
          { to: address, data: "0x95d89b41" },
          "latest"
        ]),
        rpc("eth_call", [
          { to: address, data: "0x06fdde03" },
          "latest"
        ])
      ]);

    const actualChainId = parseInt(chainId, 16);
    const actualDecimals = parseInt(decimals, 16);
    const actualSymbol = decodeString(symbol);
    const actualName = decodeString(name);

    const verified =
      actualChainId === 56 &&
      actualDecimals === 6 &&
      actualSymbol.toLowerCase() === "cngn";

    return res.status(200).json({
      success: true,
      project: "JIBAD",
      service: "cNGN Blockchain Connection",
      network: "BNB Smart Chain",
      chainId: actualChainId,
      token: actualSymbol,
      tokenName: actualName,
      decimals: actualDecimals,
      contractAddress: address,
      verified,
      status: verified ? "Connected" : "Verification failed"
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      project: "JIBAD",
      service: "cNGN Blockchain Connection",
      status: "Connection failed",
      message: error.message
    });
  }
};
