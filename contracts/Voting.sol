// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract Voting is AccessControl, ReentrancyGuard {
    bytes32 public constant PROPOSAL_CREATOR = keccak256("PROPOSAL_CREATOR");
    bytes32 public constant VOTE_MANAGER = keccak256("VOTE_MANAGER");
    event ProposalCreated(
        uint256 indexed id,
        address proposer,
        string title,
        uint256 startTime,
        uint256 endTime
    );
    event Voted(
        uint256 indexed proposalId,
        address indexed voter,
        uint256 choice,
        uint256 weight
    );
    event Delegated(address indexed delegator, address indexed delegatee);
    event VotingPowerChanged(address indexed account, uint256 newPower);
    event ProposalExecuted(uint256 indexed proposalId);
    enum ProposalStatus {
        Pending,
        Active,
        Succeeded,
        Defeated,
        Executed,
        Cancelled
    }

    struct Proposal {
        uint40 startTime;
        uint40 endTime;
        address proposer;
        uint256 minVotes;
        uint256 totalVotes;
        ProposalStatus status;
    }

    uint256 public proposalCount;
    mapping(uint256 => Proposal) public proposals;
    mapping(uint256 => string) public proposalTitles;
    mapping(uint256 => string) public proposalDescriptions;
    mapping(uint256 => mapping(address => bool)) public hasVoted;
    mapping(uint256 => mapping(uint256 => uint256)) public voteCounts; // proposalId -> choice -> count
    mapping(address => uint256) public votingPower;
    mapping(address => address) public delegations;
    mapping(address => address[]) public delegatorsToMe;

    mapping(address => uint256) public lastVoteTime;
    uint256 public coolDownPeriod = 1 hours;

    uint256 public constant MIN_DURATION = 1 days;
    uint256 public constant MAX_DURATION = 30 days;

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(PROPOSAL_CREATOR, admin);
        _grantRole(VOTE_MANAGER, admin);
    }

    function createProposal(
        string memory title,
        string memory description,
        uint256 startDelay,
        uint256 votingDuration,
        uint256 minVotes
    ) external onlyRole(PROPOSAL_CREATOR) returns (uint256) {
        require(bytes(title).length > 0, "Title required");
        require(
            votingDuration >= MIN_DURATION && votingDuration <= MAX_DURATION,
            "Invalid duration"
        );

        uint256 proposalId = ++proposalCount;
        uint256 startTime = block.timestamp + startDelay;
        uint256 endTime = startTime + votingDuration;

        proposals[proposalId] = Proposal({
            startTime: uint40(startTime),
            endTime: uint40(endTime),
            proposer: msg.sender,
            minVotes: minVotes,
            totalVotes: 0,
            status: ProposalStatus.Pending
        });

        proposalTitles[proposalId] = title;
        proposalDescriptions[proposalId] = description;

        emit ProposalCreated(proposalId, msg.sender, title, startTime, endTime);
        return proposalId;
    }

    function vote(uint256 proposalId, uint256 choice) external nonReentrant {
        require(
            block.timestamp > lastVoteTime[msg.sender] + coolDownPeriod,
            "Cooldown active"
        );

        Proposal storage proposal = proposals[proposalId];

        require(
            block.timestamp >= proposal.startTime &&
                block.timestamp <= proposal.endTime,
            "Voting not active"
        );
        require(!hasVoted[proposalId][msg.sender], "Already voted");

        uint256 power = _getEffectiveVotingPower(msg.sender);
        require(power > 0, "No voting power");

        hasVoted[proposalId][msg.sender] = true;
        proposal.totalVotes += power;
        voteCounts[proposalId][choice] += power;
        lastVoteTime[msg.sender] = block.timestamp;

        emit Voted(proposalId, msg.sender, choice, power);

        _updateStatus(proposalId);
    }

    function delegate(address to) external {
        require(to != msg.sender, "Cannot delegate to self");
        require(to != address(0), "Invalid delegatee");

        address oldDelegatee = delegations[msg.sender];
        if (oldDelegatee != address(0)) {
            for (uint256 i = 0; i < delegatorsToMe[oldDelegatee].length; i++) {
                if (delegatorsToMe[oldDelegatee][i] == msg.sender) {
                    delegatorsToMe[oldDelegatee][i] = delegatorsToMe[
                        oldDelegatee
                    ][delegatorsToMe[oldDelegatee].length - 1];
                    delegatorsToMe[oldDelegatee].pop();
                    break;
                }
            }
        }

        delegations[msg.sender] = to;
        delegatorsToMe[to].push(msg.sender);

        emit Delegated(msg.sender, to);
    }

    function updateProposal(
        uint256 proposalId,
        string memory title,
        string memory description
    ) external {
        Proposal storage proposal = proposals[proposalId];
        require(msg.sender == proposal.proposer, "Not proposer");
        require(block.timestamp < proposal.startTime, "Already started");

        proposalTitles[proposalId] = title;
        proposalDescriptions[proposalId] = description;
    }

    function executeProposal(
        uint256 proposalId
    ) external onlyRole(VOTE_MANAGER) nonReentrant {
        Proposal storage proposal = proposals[proposalId];
        require(block.timestamp > proposal.endTime, "Not ended");
        require(proposal.status == ProposalStatus.Succeeded, "Not succeeded");

        proposal.status = ProposalStatus.Executed;
        emit ProposalExecuted(proposalId);
    }

    function setCoolDownPeriod(
        uint256 newPeriod
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        coolDownPeriod = newPeriod;
    }

    function grantVotingPower(
        address account,
        uint256 amount
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        votingPower[account] += amount;
        emit VotingPowerChanged(account, votingPower[account]);
    }

    function getProposalDetails(
        uint256 proposalId
    )
        external
        view
        returns (
            string memory title,
            string memory description,
            uint256 startTime,
            uint256 endTime,
            uint256 totalVotes,
            ProposalStatus status
        )
    {
        Proposal storage p = proposals[proposalId];
        return (
            proposalTitles[proposalId],
            proposalDescriptions[proposalId],
            p.startTime,
            p.endTime,
            p.totalVotes,
            p.status
        );
    }

    function getResults(
        uint256 proposalId
    ) external view returns (uint256[] memory) {
        uint256[] memory results = new uint256[](10);
        for (uint256 i = 0; i < 10; i++) {
            results[i] = voteCounts[proposalId][i];
        }
        return results;
    }

    function _getEffectiveVotingPower(
        address account
    ) private view returns (uint256) {
        if (delegations[account] != address(0)) {
            return 0;
        }

        uint256 power = votingPower[account];
        for (uint256 i = 0; i < delegatorsToMe[account].length; i++) {
            address delegator = delegatorsToMe[account][i];
            power += votingPower[delegator];
        }

        return power;
    }

    function refreshProposalStatus(uint256 proposalId) external {
        _updateStatus(proposalId);
    }

    function _updateStatus(uint256 proposalId) private {
        Proposal storage proposal = proposals[proposalId];

        if (block.timestamp > proposal.endTime) {
            if (proposal.totalVotes >= proposal.minVotes) {
                proposal.status = ProposalStatus.Succeeded;
            } else {
                proposal.status = ProposalStatus.Defeated;
            }
        } else if (block.timestamp >= proposal.startTime) {
            proposal.status = ProposalStatus.Active;
        }
    }
}
