const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploy Account:", deployer.address);

  const Voting = await hre.ethers.getContractFactory("Voting");
  const voting = await Voting.deploy(deployer.address);

  console.log("Contract Address:", await voting.getAddress());
  console.log("Deploy!");
}

main().catch(console.error);