require("@nomicfoundation/hardhat-toolbox");
require("solidity-coverage"); // 导入覆盖率插件

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.20", // 和合约pragma对齐
    settings: {
      optimizer: {
        enabled: true,
        runs: 200
      }
    }
  },
  // 覆盖率配置（可选，默认即可）
  coverage: {
    exclude: ["test/**"], // 排除测试文件
    skipFiles: ["utils/"], // 如果有工具合约可排除
    measureStatementCoverage: true,
    measureBranchCoverage: true
  }
};