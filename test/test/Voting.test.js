const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("Voting Contract", function () {
    let Voting;
    let voting;
    let admin;
    let proposalCreator;
    let voteManager;
    let voter1;
    let voter2;
    let stranger;

    const MIN_DURATION = 86400;
    const MAX_DURATION = 2592000;
    const COOL_DOWN = 3600;

    beforeEach(async function () {
        [admin, proposalCreator, voteManager, voter1, voter2, stranger] = await ethers.getSigners();
        Voting = await ethers.getContractFactory("Voting");
        voting = await Voting.deploy(admin.address);
        await voting.waitForDeployment();

        await voting.grantRole(await voting.PROPOSAL_CREATOR(), proposalCreator.address);
        await voting.grantRole(await voting.VOTE_MANAGER(), voteManager.address);
        await voting.grantVotingPower(voter1.address, 100);
        await voting.grantVotingPower(voter2.address, 50);
    });

    describe("Deployment & Role Control", function () {
        it("Should set correct admin roles", async function () {
            expect(await voting.hasRole(await voting.DEFAULT_ADMIN_ROLE(), admin.address)).to.be.true;
            expect(await voting.hasRole(await voting.PROPOSAL_CREATOR(), admin.address)).to.be.true;
            expect(await voting.hasRole(await voting.VOTE_MANAGER(), admin.address)).to.be.true;

            expect(await voting.hasRole(await voting.PROPOSAL_CREATOR(), proposalCreator.address)).to.be.true;
            expect(await voting.hasRole(await voting.VOTE_MANAGER(), voteManager.address)).to.be.true;
            expect(await voting.hasRole(await voting.PROPOSAL_CREATOR(), stranger.address)).to.be.false;
        });

        it("Should revert when non-admin grant voting power", async function () {
            await expect(
                voting.connect(stranger).grantVotingPower(voter2.address, 50)
            ).to.be.revertedWithCustomError(voting, "AccessControlUnauthorizedAccount");
        });

        it("Should revert when non-proposalCreator create proposal", async function () {
            await expect(
                voting.connect(stranger).createProposal(
                    "Test Proposal",
                    "Test Description",
                    0,
                    MIN_DURATION,
                    10
                )
            ).to.be.revertedWithCustomError(voting, "AccessControlUnauthorizedAccount");
        });

        it("Should revert when non-voteManager execute proposal", async function () {
            await voting.connect(proposalCreator).createProposal(
                "Test",
                "Desc",
                0,
                MIN_DURATION,
                10
            );
            await time.increase(MIN_DURATION + 1);
            await voting.refreshProposalStatus(1);
            await expect(
                voting.connect(stranger).executeProposal(1)
            ).to.be.revertedWithCustomError(voting, "AccessControlUnauthorizedAccount");
        });

        it("Should revert when non-admin set cool down period", async function () {
            await expect(
                voting.connect(stranger).setCoolDownPeriod(7200)
            ).to.be.revertedWithCustomError(voting, "AccessControlUnauthorizedAccount");
        });
    });

    describe("Proposal Creation", function () {
        it("Should create proposal successfully", async function () {
            const tx = await voting.connect(proposalCreator).createProposal(
                "Test Proposal",
                "Test Description",
                0,
                MIN_DURATION,
                10
            );

            await expect(tx)
                .to.emit(voting, "ProposalCreated")
                .withArgs(1, proposalCreator.address, "Test Proposal", await time.latest(), await time.latest() + MIN_DURATION);

            expect(await voting.proposalCount()).to.equal(1);
            const details = await voting.getProposalDetails(1);
            expect(details.title).to.equal("Test Proposal");
            expect(details.description).to.equal("Test Description");
            expect(details.startTime).to.equal(await time.latest());
            expect(details.endTime).to.equal(await time.latest() + MIN_DURATION);
            expect(details.status).to.equal(0); // Pending
        });

        it("Should revert when title is empty", async function () {
            await expect(
                voting.connect(proposalCreator).createProposal(
                    "",
                    "Test Description",
                    0,
                    MIN_DURATION,
                    10
                )
            ).to.be.revertedWith("Title required");
        });

        it("Should revert when duration < MIN_DURATION", async function () {
            await expect(
                voting.connect(proposalCreator).createProposal(
                    "Test",
                    "Desc",
                    0,
                    MIN_DURATION - 1,
                    10
                )
            ).to.be.revertedWith("Invalid duration");
        });

        it("Should revert when duration > MAX_DURATION", async function () {
            await expect(
                voting.connect(proposalCreator).createProposal(
                    "Test",
                    "Desc",
                    0,
                    MAX_DURATION + 1,
                    10
                )
            ).to.be.revertedWith("Invalid duration");
        });
    });

    describe("Delegation", function () {
        it("Should delegate successfully", async function () {
            const tx = await voting.connect(voter1).delegate(voter2.address);
            await expect(tx)
                .to.emit(voting, "Delegated")
                .withArgs(voter1.address, voter2.address);
            expect(await voting.delegations(voter1.address)).to.equal(voter2.address);
        });

        it("Should revert when delegate to self", async function () {
            await expect(
                voting.connect(voter1).delegate(voter1.address)
            ).to.be.revertedWith("Cannot delegate to self");
        });

        it("Should revert when delegate to zero address", async function () {
            await expect(
                voting.connect(voter1).delegate(ethers.ZeroAddress)
            ).to.be.revertedWith("Invalid delegatee");
        });

        it("Should have 0 voting power when delegated", async function () {
            await voting.connect(voter1).delegate(voter2.address);
            await voting.connect(proposalCreator).createProposal("Test", "Desc", 0, MIN_DURATION, 10);
            await time.increase(1);
            await expect(
                voting.connect(voter1).vote(1, 0)
            ).to.be.revertedWith("No voting power");
        });

        it("Should include delegated power when others delegate to me", async function () {
            await voting.connect(voter1).delegate(voter2.address);
            await voting.connect(proposalCreator).createProposal("Delegate Test", "Desc", 0, MIN_DURATION, 10);
            await time.increase(1);
            await voting.connect(voter2).vote(1, 0);
            expect(await voting.voteCounts(1, 0)).to.equal(150);
        });
    });

    describe("Voting", function () {
        let proposalId;

        beforeEach(async function () {
            await voting.connect(proposalCreator).createProposal(
                "Vote Test",
                "Vote Desc",
                0,
                MIN_DURATION,
                10
            );
            proposalId = 1;
            await time.increase(1);
            await voting.refreshProposalStatus(proposalId);
        });

        it("Should vote successfully", async function () {
            const tx = await voting.connect(voter1).vote(proposalId, 0);
            await expect(tx)
                .to.emit(voting, "Voted")
                .withArgs(proposalId, voter1.address, 0, 100);

            expect(await voting.hasVoted(proposalId, voter1.address)).to.be.true;
            expect(await voting.voteCounts(proposalId, 0)).to.equal(100);
            expect((await voting.getProposalDetails(proposalId)).totalVotes).to.equal(100);
            expect(await voting.lastVoteTime(voter1.address)).to.equal(await time.latest());
            expect((await voting.getProposalDetails(proposalId)).status).to.equal(1); // Active
        });

        it("Should revert when cooldown is active", async function () {
            await voting.connect(voter1).vote(proposalId, 0);
            await time.increase(COOL_DOWN - 100);
            await expect(
                voting.connect(voter1).vote(proposalId, 1)
            ).to.be.revertedWith("Cooldown active");
        });

        it("Should revert when voting not in active period (before start)", async function () {
            await voting.connect(proposalCreator).createProposal(
                "Delayed",
                "Desc",
                3600,
                MIN_DURATION,
                10
            );
            await expect(
                voting.connect(voter1).vote(2, 0)
            ).to.be.revertedWith("Voting not active");
        });

        it("Should revert when voting not in active period (after end)", async function () {
            await time.increase(MIN_DURATION + 1);
            await voting.refreshProposalStatus(proposalId); // 刷新状态为Defeated/Succeeded
            await expect(
                voting.connect(voter1).vote(proposalId, 0)
            ).to.be.revertedWith("Voting not active");
        });

        it("Should revert when already voted", async function () {
            await voting.connect(voter1).vote(proposalId, 0);
            await time.increase(COOL_DOWN + 1);
            await expect(
                voting.connect(voter1).vote(proposalId, 1)
            ).to.be.revertedWith("Already voted");
        });

        it("Should revert when no voting power", async function () {
            await expect(
                voting.connect(stranger).vote(proposalId, 0)
            ).to.be.revertedWith("No voting power");
        });
    });

    describe("Proposal Update", function () {
        let proposalId;

        beforeEach(async function () {
            await voting.connect(proposalCreator).createProposal(
                "Old Title",
                "Old Desc",
                3600,
                MIN_DURATION,
                10
            );
            proposalId = 1;
        });

        it("Should update proposal successfully", async function () {
            await voting.connect(proposalCreator).updateProposal(
                proposalId,
                "New Title",
                "New Desc"
            );
            const details = await voting.getProposalDetails(proposalId);
            expect(details.title).to.equal("New Title");
            expect(details.description).to.equal("New Desc");
        });

        it("Should revert when not proposer", async function () {
            await expect(
                voting.connect(stranger).updateProposal(
                    proposalId,
                    "Hack",
                    "Hack Desc"
                )
            ).to.be.revertedWith("Not proposer");
        });

        it("Should revert when proposal already started", async function () {
            await time.increase(3600 + 1);
            await voting.refreshProposalStatus(proposalId); // 刷新为Active
            await expect(
                voting.connect(proposalCreator).updateProposal(
                    proposalId,
                    "Late Update",
                    "Late Desc"
                )
            ).to.be.revertedWith("Already started");
        });
    });

    describe("Proposal Execution", function () {
        let proposalId;

        beforeEach(async function () {
            await voting.connect(proposalCreator).createProposal(
                "Execute Test",
                "Desc",
                0,
                MIN_DURATION,
                10
            );
            proposalId = 1;
            await time.increase(1);
            await voting.connect(voter1).vote(proposalId, 0);
        });

        it("Should execute proposal successfully", async function () {
            await time.increase(MIN_DURATION + 1);
            await voting.refreshProposalStatus(proposalId);
            expect((await voting.getProposalDetails(proposalId)).status).to.equal(2);

            const tx = await voting.connect(voteManager).executeProposal(proposalId);
            await expect(tx)
                .to.emit(voting, "ProposalExecuted")
                .withArgs(proposalId);
            expect((await voting.getProposalDetails(proposalId)).status).to.equal(4); // Executed
        });

        it("Should revert when proposal not succeeded", async function () {
            await voting.connect(proposalCreator).createProposal(
                "Failed",
                "Desc",
                0,
                MIN_DURATION,
                200
            );
            await time.increase(1);
            await voting.connect(voter2).vote(2, 0);

            await time.increase(MIN_DURATION + 1);
            await voting.refreshProposalStatus(2);

            expect((await voting.getProposalDetails(2)).status).to.equal(3);
            await expect(
                voting.connect(voteManager).executeProposal(2)
            ).to.be.revertedWith("Not succeeded");
        });

        it("Should revert when proposal not ended", async function () {
            await voting.connect(proposalCreator).createProposal(
                "Not Ended Test",
                "Desc",
                0,
                MIN_DURATION,
                50
            );
            const newProposalId = 2;

            await time.increase(1);
            await voting.refreshProposalStatus(newProposalId);

            await voting.connect(voter2).vote(newProposalId, 0);

            await time.increase(3600);

            await expect(
                voting.connect(voteManager).executeProposal(newProposalId)
            ).to.be.revertedWith("Not ended");
        });
    });

    describe("View Functions & Status Update", function () {
        it("Should return correct proposal details", async function () {
            await voting.connect(proposalCreator).createProposal(
                "View Test",
                "View Desc",
                1000,
                MIN_DURATION,
                50
            );
            const details = await voting.getProposalDetails(1);
            expect(details.title).to.equal("View Test");
            expect(details.description).to.equal("View Desc");
            expect(details.startTime).to.equal((await time.latest()) + 1000);
            expect(details.endTime).to.equal((await time.latest()) + 1000 + MIN_DURATION);
            expect(details.status).to.equal(0); // Pending
        });

        it("Should return correct vote results", async function () {
            await voting.connect(proposalCreator).createProposal("Result Test", "Desc", 0, MIN_DURATION, 10);
            await time.increase(1);
            await voting.connect(voter1).vote(1, 0);
            await voting.connect(voter2).vote(1, 1);

            const results = await voting.getResults(1);
            expect(results[0]).to.equal(100);
            expect(results[1]).to.equal(50);
            expect(results[2]).to.equal(0);
        });

        it("Should update status to Defeated when votes < minVotes", async function () {
            await voting.connect(proposalCreator).createProposal(
                "Defeated Test",
                "Desc",
                0,
                MIN_DURATION,
                200
            );
            await time.increase(1);
            await voting.connect(voter1).vote(1, 0);

            await time.increase(MIN_DURATION + 1);
            await voting.refreshProposalStatus(1);

            expect((await voting.getProposalDetails(1)).status).to.equal(3);
        });

        it("Should update cool down period successfully", async function () {
            await voting.setCoolDownPeriod(7200);
            expect(await voting.coolDownPeriod()).to.equal(7200);
        });
    });
});