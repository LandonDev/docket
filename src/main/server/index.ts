import { browserHooks } from './browser/hooks'
import { homedir, hostname, loadavg } from 'node:os'
import { ReceivedCopies, copyHeldHere, readPiece } from './copyThere'
import { TestStore } from './modelTests/store'
import { configureTrials, isTrial, loadTrialMarks, wallPending, wallRefusal } from './modelTests/fence'
import { Runner, trialWallHost, type FarAttempt, type FarRuns, type RunnerRegistry } from './modelTests/runner'
import { placeAttempt, projectFor } from './modelTests/place'
import { findBwrap } from './modelTests/wall'
import { handleTests, type TestsRpcDeps } from './modelTests/rpc'
import { Judge } from './modelTests/judge'
import type { Piece } from './modelTests/made'
import { emptyConfigOf, scratchRootOf } from './modelTests/scratch'
import { seatRoomOf } from './modelTests/room'
import { testEstimateFacts } from './modelTests/facts'
import type { ModelTestsPush } from '@shared/contract-modelTests'
import type { SisterExchange } from '@shared/contract-sister'
import { seatName, type Seat, type SeatRoom, type TestTask } from '@shared/modelTests'
import { effectivePreamble, substitutePreamble } from '@shared/preamble'
import { uiOpener, type UiOpener } from './uiOpen'
import { dropAnswers, failAnswers, FAILED_ANSWER } from './answerSeams'
import { antigravityRowName, vault, type ServiceId } from 'aliax-core'
import { configureMuseDirs, configureMuseSkills, migrateMuseDirs, removeGivenMuseDirs } from './museConfigDirs'
import { hubFromEnv, type HubClient } from './hub'
import { existsSync, readFileSync } from 'node:fs'
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join, resolve, basename } from 'node:path'
import { handleM3a } from './m3a'
import { withinRoots } from './fspaths'
import { Notes } from './notes'
import { ProjectLogos } from './projectLogos'
import { AccountsService, accountsPusher } from './accounts'
import { REVEAL_INVALID, type RevealParams } from '@shared/contract-work-reveal'
import { waitsFor } from './eta/waits'
import { ACCOUNT_PROVIDERS, pickedProviderOf, isRoutedProvider, PROVIDER_OF, SERVICE_OF, type AccountProvider } from '@shared/accounts'
import { gateway as runningGateway, startGateway, type Gateway, type SpawnGatewayChild } from './gateway'
import { BootResumer } from './resumeAfterBoot'
import { Admission, swapBytes } from './admission'
import { AwayService } from './away'
import { placesOf, soleKeyOf, storeWorkspaceKeys } from './workspaceKeys'
import { allLinks } from './work/links/rows'
import { configureJobShelf, JobShelf } from './work/shelf'
import { workEnabled, workspaceIdsOf } from './work/scope'
import { closeWarmPools, retireWarm, retireWarmPools, setWarmMemoryFloor, warmStatuses } from './drivers/warm'
import { observeHooks } from './gatewayObserve'
import { HeadroomStore } from './headroom'
import { flushLaunchFacts } from './launchFacts'
import { finishSavesNow } from './saveFile'
import { WebSocketServer, type WebSocket } from 'ws'
import { createServer } from 'node:http'
import { CATALOG, modelInfo, offeredProviders, visibleCatalog, type ProviderId } from '@shared/catalog'
import { actingKind, hostKind, mayAct, type Caller, type ComputerKind, type HostKind, type ManagedBy } from '@shared/computerKind'
import { bindingsStatus } from '@shared/syncStatus'
import type { CheckoutsList } from '@shared/checkouts'
import { lifeosAddress } from '@shared/pagePolicy'
import { networkRefusalOf, providerRefused, refusalCodeOf, refusalKey, unansweredFor } from './failureKind'
import { softRequest, withoutModes } from '@shared/softEfforts'
import { ClientRequestSchema, type ClientRequest, type CreateSessionReply, type ServerFrame, type ServerPush, type ServerResponse } from '@shared/contract'
import { hasCreateSteps, runCreateSteps, type ItemFailed } from './createSteps'
import type { SessionChanges, SessionPage } from '@shared/wire'
import type { WorkspaceMeta } from '@shared/domain'
import {
  METHOD_CAPABILITY,
  BARE_LOCAL_CAPS,
  actingCaps,
  bareLocal,
  capabilityRefusal,
  CONTRACT_VERSION,
  HOST_FEATURES,
  SECTOR_DIRECTORY_FEATURE,
  PERSISTENT_FEATURE,
  WATCH_OWN_FEATURE,
  LOCAL_PRINCIPAL,
  accessCeiling,
  allows,
  principalCaps,
  requiredCapability,
  type Principal
} from '@shared/capabilities'
import { loadEnvironmentId } from './remote/environment'
import { dropOwnBridge, takeOwnBridge, ownerLinkKey, workerBridge } from './remote/linkDefaults'
import { handleRemote, type RemoteContext } from './remote/handlers'
import { buildFacts, hostHeadless, hostPlatform } from '../buildInfo'
import { HOST_NAME_KEY, hostLabel, loadSystemName, onHostLabel, setChosenHostName } from '../hostLabel'
import { doctorDataMove } from '../dataMoveBoot'
import { doctorStartFresh } from '../startFresh'
import { shortHostName } from '@shared/hostNames'
import type { BuildFacts } from '@shared/deployDrift'
import type { MediaRange } from '@shared/contract-fsgit'
import { MasterReleaseWatcher } from '../deployDrift'
import { resetUnread, usageAnswers, usageSamples } from './usageSamples'
import { AccountSync, accountSyncHooks } from './remote/accountSync'
import { Peers, openKeyProbe, type WorkspaceSnapshot } from './remote/peers'
import { peerWakeLine } from './remote/peerWake'
import { Givers, claimsGiver, giverMoveBytes } from './devices/giver'
import { signBytes } from '@shared/devices/keys'
import { fenceOpen, givenHost, givenHostRefusal, hereTarget, manageRule, ownCaller, ownFenceRefusal, relayedRefusal, actsAsGiven } from './devices/hostRules'
import { FarAskBook, type FarWho } from './remote/farAskBook'
import type { FarAskReport } from '@shared/farAsks'
import { WORK_SETTING_KEY } from '@shared/work/scope'
import { DeviceIdentities } from './devices/identity'
import { GiverDevices, boxHolds, type ManifestSource } from './devices/giverDevices'
import { ComputersReadCache, withTimeoutStatus } from './devices/computersCache'
import type { DeviceBinding, GiverRecord, RekeyStart } from '@shared/contract-devices'
import { DeviceBindings, deviceBindingsHook } from './devices/binding'
import { ManagedHere, managedBound, managedCallRefusal, managedRequestRule, purgeManagedCopies } from './devices/managedFence'
import { DeviceMailbox } from './devices/mailbox'
import { DeviceOffers } from './devices/offers'
import { GiverOffers, tokenIdentity } from './devices/giverOffers'
import { Farewell, type FarewellHook } from './devices/farewell'
import { SetupPairings } from './devices/setupPairings'
import { SetupLinks, type LifeosGrant } from './devices/setup/makeLink'
import { SetupThisPc, CODES_NAME } from './devices/setup/useLink'
import { GiverRekeys, Rekeys } from './devices/rekey'
import { RekeyHere } from './devices/rekeyHere'
import type { DevicesPush as SetupPush } from '@shared/contract-devices'
import type { DevicesPush } from '@shared/contract-devices'
import type { Letter } from '@shared/devices/envelope'
import { GivenComputer, givenComputerHooks, givenSetupHooks, storedKind, storedManaged } from './devices/given'
import { HarnessSync, handleHarness, harnessSyncDefault } from './remote/harnessSync'
import { PeerHomes } from './remote/peerHomes'
import { DeployTrigger, Publisher, enforcesCommit, handleHost, installedAppOf, scriptsEnv, updaterDrains, type HostJobs } from './hostJobs'
import { BOX_DATA_DIR, DrainDoor, LogDrain, UpdateDrain, sameDir } from './updateDrain'
import { DRAIN_CEILING_SETTING, DRAIN_WINDOW_SETTING, drainTimes, type DrainFact } from '@shared/updateDrain'
import type { DrainSettings } from '@shared/contract-drain'
import { NightProofs, startNightGate, startTouchWatch } from './nightProofs'
import { loginShell, whichWin } from './loginShell'
import { onPath as programAt } from './brokerPlace'
import { MEMORY_WALK_REUSE_MS, MemorySync, handleMemory, nudgeInTurn, takesMemoryNudge } from './remote/memorySync'
import { ProjectLinker } from './remote/projectLinks'
import { ProjectSettingsSync, withoutPreambles } from './remote/projectSettingsSync'
import { RulesSync } from './remote/rulesSync'
import { StoreSync } from './remote/storeSync'
import { AddonStore } from './addonStore'
import { SkillStore } from './skillStore'
import { storePushes, storeRpc } from './storeRpc'
import { AddonHost } from './addons/addonHost'
import { AddonExposure } from './addons/exposure'
import { configureOwnSignIn } from './addons/ownSignIn'
import { hasAddons, visibleAddons, addonScopeOf } from './addons/scope'
import { watchScopeFlips } from './addons/scopeFlip'
import {
  appAddonAdd,
  appAddonCall,
  appAddonEdit,
  appAddonFind,
  appAddonKey,
  appAddonList,
  appAddonRecipe,
  appAddonRemove,
  appAddonSignIn,
  type AddonToolDeps
} from './addons/tools'
import { AddonSignInMac, addonSignInRoute } from './addons/signInPeer'
import { addonGrantHook, grantSourceFor, vaultGrantSource } from './addons/grants'
import { AddonGrants, addonGrantsHook, grantRpc } from './addons/addonGrants'
import { oauthFlow } from './addons/oauthFlow'
import { probeFields } from './addons/grantProbe'
import { ADDON_SERVICE } from '@shared/addonGrant'
import type { SpawnAddonHost } from './addons/addonWire'
import { approverOf, assertMayAnswer, type Writer } from '@shared/addons'
import { AwaySync } from './remote/awaySync'
import { APPEARANCE_REFUSAL, AppearanceBook, AppearanceSync, writesAppearance } from './remote/appearanceSync'
import { LAYOUT_REFUSED, mayReadLayout, WorkspaceLayoutBook, WorkspaceLayoutSync } from './remote/workspaceLayoutSync'
import { SessionMover, handleSessionMove, onMovePeerPush, type MoveLink } from './remote/sessionMover'
import { JOB_CODE_MOVE_FEATURE, PROJECT_MOVE_FEATURE } from '@shared/moveFeature'
import { trustedWorkStarter } from './remote/workStarter'
import { MOVE_FEATURE, moveCallerOf, moveRefusal, moveTermsHere, type MoveAsker, type MoveEnd } from '@shared/moving'
import { createAwayHistory } from './awayHistory'
import { createReviewPins } from './reviewPins'
import { createReviewStore } from './reviews/store'
import { Reviews, setReviews } from './reviews/engine'
import { forcedLimitedFrom } from './reviews/canRun'
import { seatDoorRefusal } from './reviews/doors'
import { materialOf, writeMaterial } from './reviews/material'
import { modelNow } from '@shared/modelsNow'
import { antigravityHost } from '@shared/antigravity'
import { modelApproved } from '@shared/rulesValues'
import { branchOf, buildMergeBundle, defaultBranchOf, dropTree, treeAt, treesDirOf, worktreeOf } from './mergeBranch'
import { joinRounds, reviewView, watchReviews, type ReviewsDeps } from './reviews/list'
import { ReviewsLists, tellingWrites, type ReviewsWatcher } from './reviews/listCache'
import { createPageTitles } from './resources/pageTitles'
import { claudeConfigDir, codexHomeDir, registerMoveModule, tableMoveModule } from './sessionMove'
import { AskBook, askLanded, askReleased, ASKS_REFUSED, askWindowRefusal, keepAskPicture, noteAsks, pressAsk, setAskTools, type AskCaller } from './askList'
import { readNoteAsks } from '@shared/contract-askList'
import { CHATS_KEY, WORK_CHATS_KEY } from '@shared/workspaceKey'
import { AskListSync } from './remote/askListSync'
import { reviewHistory } from './reviews/history'
import { recordKept } from './reviews/toRounds'
import { engineReviewing, setOpenReviewCheck } from './reviews/seats'
import { recordRound } from './eta/rounds'
import { REVIEW_HISTORY_LIMIT } from '@shared/contract-reviewHistory'
import { limitMoveModule } from './limitMove'
import { firstRulesMoveModule } from './firstRulesMove'
import type { BrowserEndpoints } from '@shared/browserEndpoints'
import { BROWSER_ENDPOINT_ACK_MS, OwnerBrowserEndpoints } from './remote/ownerBrowserEndpoints'
import { PeerBrowserEndpoints } from './remote/peerBrowserEndpoints'
import { PEER_IDENTITY_PUSH, PeerCalls, handlePeerRequest, replyOverLink, type LinkRequest, type PeerRegisterResult } from './remote/peerCalls'
import { IDENTITY_HELD, IDENTITY_TWIN, IdentityNotice, PeerIdentities, doctorIdentity, identityCheck, machineSaid } from './remote/peerIdentity'
import { socketAnswers } from './remote/socketAlive'
import { BoundWatch, boundMiss, isBound } from './remote/peerBound'
import { LinkStart } from './remote/linkStart'
import type { HardwareSaid, IdentityCheck } from '@shared/hardware'
import { handlePeerPull, macWriteStages } from './macWriteStage'
import { MacBridge, handleMacBridge } from './remote/macBridge'
import { CrossHostThreads } from './remote/crossHostThreads'
import { hostOffers } from './remote/hostOffers'
import { LINK_STEPS, LinkRefusals, badRequestWords, methodWord } from './remote/linkRefusals'
import { FarLanes } from './remote/farLanes'
import { HostLinks, RelayRoster } from './remote/hostLinks'
import { ThreadForwardRelay } from './remote/threadForward'
import { BridgeForwardRelay, BridgeReach } from './remote/bridgeForward'
import { BRIDGE_FORWARD_FEATURE, FORWARD_FEATURE, forwardTerms } from '@shared/forwarding'
import { CROSS_HOST_CALL_MS, decodeAgentId, CROSS_HOST_OFFER, MAC_HOST_ALIAS, TRIAL_OFFER, type CrossHostCaller, type FleetAnswer, type TrialArgs } from '@shared/contract-crosshost'
import { CrossHostAgents } from './crossHostAgents'
import { HostDevicesHub, MacDevices, handleHostDevices, holdsBridgeCap, isMacHost } from './devices/hostDevices'
import { readSimulatorHolders } from './devices/ledger'
import { MergeReviews, mergeReviews, setMergeReviews } from './mergeReview'
import { atFirstWrite, fastForwardMerge, treesRootOf } from './mergeBranch'
import { MacThreadTokens, MacTools, macToolsHooks, rebootWhenSettled } from './macTools'
import type { AppRef } from '@shared/computer/protocol'
import type { ComputerToolName } from '@shared/computer/tools'
import { computerUnavailable } from './computer/binary'
import { computerHooks, type ComputerHost } from './computer/mcp'
import type { VmPreviews } from './work/winvm/picture'
import { configureManagedKey, driveRefusal } from './video/managedKeys'
import { ComputerPreviews, handleComputerPreview } from './computer/preview'
import { VideoRelay } from './video/relay'
import { VideoRpc, handleVideo } from './video/rpc'
import { VideoWatchersRpc, handleVideoWatchers } from './video/watchers'
import type { KeyKind, PublishViewer } from '@shared/video/watchRule'
import { VideoSockets, refuseVideoUpgrade } from './video/sockets'
import { serversDoctor } from './servers/doctor'
import { ServersHost, handleServers } from './servers/host'
import type { WebDoors } from './servers/web'
import { servePeerCall } from './remote/peerCalls'
import { judgeFile, serversBarred } from './servers/threads'
import type { ServiceRuntime } from './servers/link'
import { SERVERS_FAR } from '@shared/contract-servers'
import { FAR_CALL_MS } from '@shared/servers/peer'
import { ServerStreams } from './servers/streams'
import { bridgeServerTools, callServerTool, setServerTools } from './servers/tools'
import { SERVER_STREAM_PATH } from '@shared/servers/wire'
import { VIDEO_PATH } from '@shared/contract-video'
import { VIDEO_PUBLISH_PATH } from '@shared/contract-videopublish'
import { BROWSER_VIDEO_SETTING, SCREEN_TAKEOVER_SETTING, VIDEO_REMOTE_SETTING, browserVideoOn, screenTakeoverWhileHere, videoRemoteOn } from '@shared/video/settings'
import { SessionHolds, computerBannerHooks, handleComputerProofHold } from './computer/hold'
import { ComputerRpc } from './computer/rpc'
import { ComputerSettingsRpc } from './computer/settingsRpc'
import { ComputerVideo } from './computer/videoFeed'
import { VideoPublishing } from './video/published'
import { ScreenDrive, ScreenVideo } from './computer/screenVideo'
import { ScreenWheel } from './video/screenWheel'
import { screenEnvOf } from '@shared/video/screen'
import { VideoPublisher, judgeWatch, machineKind } from './video/publisher'
import { ComputerService } from './computer/service'
import { ComputerSessions } from './computer/sessions'
import { configureHeldComputer, configureScreenDriven, HELD_STALE } from './computer/run'
import { configureDriveSessions, driveComputer } from './computer/drive'
import { ComputerHistory, KEEP_PICTURES_SETTING, historyPicturesFromEnv, historyRoot } from './computer/history'
import { ComputerHistoryRpc, handleComputerHistory } from './computer/historyRpc'
import { SessionScheduler } from './computer/schedule'
import { setSessionTierGate } from './computer/tierGate'
import { pruneStaleShots } from './computer/shots'
import { ComputerBridge, computerBridgeHooks } from './computer/bridge'
import { chooseMac } from './computer/chooseMac'
import { computerPinFromEnv } from './computer/pin'
import { bridgedLanding } from './remote/macComputer'
import { macComputerKey, parseMacComputerKey } from '@shared/contract-maccomputer'
import { OfflineError, ThreadResources } from './threadResources'
import { SharedScanner, ThreadPorts } from './threadPorts'
import { PortTail } from './portTail'
import { DEFAULT_CALL_CAP_BYTES, MEMORY_CAP_SETTING, ProcessGuard, guardInstanceEnv, guardInstanceOf, hostGuardDeps, setGuardInstance } from './processGuard'
import { notDevServer } from '@shared/devServerRules'
import { PortSweep } from './portSweep'
import { readTaskLog } from './taskLog'
import { wireRuns } from './runWiring'
import { DevRuns } from './devRuns'
import { PortLogs } from './portLog'
import { PortForwardHost } from './remote/portForward'
import { MacPortForwards, forwardSettingKey } from './remote/macPorts'
import { PortSource } from './remote/portSource'
import { WipMirror, WipRefs } from './remote/wipRefs'
import { StartAgain, isRetired, retire, setStartAgain, startFromWip, type StartFromWipDeps } from './startAgain'
import { INDEX_ROWS } from './fleet/find'
import { FleetThreads, boundBoxOf, type FleetPeer } from './fleet/threads'
import { keptLineOf, KeptJobs, LINE_PREFIX, setReadGate } from './fleet/keptJobs'
import { BranchClaimer, FleetClaims } from './fleet/claims'
import { forwardKey, lookPortsSource, setLookPorts, withdrawLookEndpoint } from './lookPorts'
import { PORTS_OFFER, type ForwardedPort } from '@shared/contract-ports'
import { runMacCommand } from './remote/macRunner'
import { MAC_APPROVAL_WAIT_MS, MAC_BRIDGE_OFFER, type MacRunResult } from '@shared/contract-macbridge'
import type { MacBridgePush, MacHeldPush } from '@shared/contract-macbridge'
import type { MacPeerMethod } from '@shared/contract-macjobs'
import { appBrowserCall, appBrowserTools } from './browser/bridgeTools'
import { BrowserPlacer, placeOrder } from './browser/place'
import { BOX_ACTS_AS, FarBrowser, farBrowserHooks } from './browser/remote'
import { BrowserCallServer, farDownloads } from './remote/browserCall'
import { BROWSER_PAGES_OFFER } from '@shared/contract-browsercall'
import { MacRunCalls, MacRunLive } from './macRunLive'
import { macBridgeLandingRoot } from './macBridgeLanding'
import { addEnvironment, refreshEnvironmentKey, environmentKey, listEnvironments, originOf, removeEnvironment, sealEnvironmentKey, sealedEnvironmentKeys } from './remote/environments'
import { LIVE_STATUSES } from '@shared/session-lifecycle'
import { isHeadless, personsDesktop } from '../headless'
import { isHomeBox, isWorker, readWorker } from '../worker'
import type { SelfUpdateOutcome } from '../updateTrigger'
import { RemoteAuth } from './remote/auth'
import { isTempCodeOrigin, readLocalTempCodeOrigins, readTempCodeOrigins } from './remote/tempcodeOrigins'
import { startRemoteListener, type RemoteListener } from './remote/listener'
import { fenceCaller, type CallerFence } from './remote/callerFence'
import { ownerHolds, ownerReader, ownerSecret } from './remote/ownerReads'
import { noteShort, sweepShort } from './remote/shortKeys'
import { createMcpHandler } from './remote/mcp'
import { isThreadNotice, Notifier } from './remote/notifier'
import { MacPresenceWatcher, type PresenceSource } from '../presence'
import type { PersonIdleSource } from '../personIdle'
import { HostRelay, PeerRelayTransport } from './remote/relay'
import { RelayServer } from './remote/relayServe'
import type { PowerState, ScreenState } from '@shared/contract-relay'
import type { MacPresence, RelayBrowserEndpointsArgs } from '@shared/contract-relay'
import { apnsFromEnv } from './remote/apns'
import { ActivityFeed, PushRegistry, masterCardLine } from './remote/push'
import { deliverWebhooks, webhookPayload } from './remote/webhooks'
import { createUiHandler } from './remote/ui'
import { pairingOrigin, readRemoteSettings } from './remote/handlers'
import type { EventRow, SessionMeta } from '@shared/events'
import type { RemoteChildRecord } from './crossHostAgents'
import { writtenByOwner } from '@shared/events'
import { openDb, Store } from './db'
import { migrateHousePreamble, seedHousePreamble } from './projectPreamble'
import { EventReader, startCheckpointWorker } from './dbWorkers'
import { handleFsGit } from './fsgit'
import { workRoot } from './workRoot'
import { setPageRules } from './pageFiles'
import { insideRealRoots, readMediaRange, serverMediaRoots, setMediaDenied, setMediaHost, setMediaRoots, workMediaRoot } from './media'
import { setSearchDenied } from './search'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { handleCheckpoint } from './checkpointRpc'
import { CheckpointTurns } from './checkpointTurns'
import { checkpointRow, checkpointThread, IN_TURN_STATUSES, RepoCheckpoints } from './checkpointRepos'
import { STEER_POINT_AFTER_MS } from './openSteers'
import { startLoopWatch, watchdogFor } from './loopWatch'
import { watchStats } from './treewatch'
import { watchFailures } from './watchGuard'
import { folderReader as folderReaderNow } from './work/files/places/winDir'
import { Linear, handleLinear } from './linear'
import { GithubInbox, handleGithubInbox } from './githubInbox'
import { SessionRegistry } from './sessions'
import { localThreadOf, userTextByOf } from './userTextBy'
import { markOwnWindow, needClearRefusal } from './needClear'
import { doctorDoor, localRefusal, markOwnerKey, operatorState, OWNER_PRESSES, ownerPressRefusal, pressesAsHim, watchDoor, type OperatorDoor } from './localCaller'
import { randomUUID } from 'node:crypto'
import { hisPress } from './hisPress'
import { asksForPlan, planBegins, sameJob, underOwnRules, wireJobOf } from './orchestration'
import { RunPlans, RunPlanStore, setRunPlans } from './runPlan'
import { readBriefFile } from './runPlan/tool'
import { hisWordAfter } from './runPlan/word'
import { GO_QUEUE_MS, GO_WORDS_REFUSAL, goRides, goWords, type JoinedThread, type PlanThread, type RunFact } from '@shared/runPlan'
import { writePlaybook } from './playbook/write'
import { PlaybookSuggestions } from './playbook/suggestions'
import { bookForEngine, bookRefusal, bookState, nextRevision, recipePressRefusal, staleRefusal } from './reviews/recipes'
import { deliverOnRecord, deliverToMaster, forwardFilesLeft, forwardMessage } from './forward'
import { pairable } from '@shared/projectLinks'
import { htmlRenderRoot, readPage, setDraftKeeper } from './htmlRender'
import { configureAgyPath, doctorVersions, forgetLoginPath, harnessEnv, installProvider, resolveBinary, onAppVersions, resolveAppBridgeLaunch, runDoctor, updateProvider, withOlderThreads } from './drivers/binaries'
import { HeldUpdates } from './drivers/heldUpdate'
import { configureAntigravityProfiles, configureAntigravitySkills } from './antigravityProfiles'
import { agyPathState, antigravitySignIn } from './antigravitySignIn'
import { KEEPER_KEY, keeperOn, type KeeperState } from '../keeper'
import { UPDATE_IDLE_KEY, updatesWhenIdle } from '../updateTrigger'
import { UpdateIdle, type UpdaterPort } from './updateIdle'
import { HERE_IDLE_MS } from '@shared/hostFacts'
import { brokerRun, ReadinessReader } from './readiness'
import { HostTools } from './hostTools'
import { agySlotOf } from './drivers/antigravity'
import { antigravityUsage } from './antigravityUsage'
import { probeCatalogOf, probeCatalogs } from './drivers/catalogProbe'
import { codexTiersReady, probeCodexTiers, startCodexTiers } from './drivers/codexTiers'
import { forgetClaudeTiers, startClaudeTiers } from './drivers/claudeTiers'
import { forgetCodexVersion, installedCodexVersion, noticeCodexFound } from './drivers/codexVersion'
import { codexRowWarning, codexSignInFile } from './drivers/codexSignIn'
import { backfillMirrors, cappedThreadDigest, clearFencedMirrors, stopMirrors, INLINE_DIGEST_MAX_CHARS, threadDigest, threadDigestAround } from './mirror'
import { batchNow, SISTER_READ_MAX_CHARS, type SisterReadDeps } from './sister/reads'
import { HeadStarts } from './sister/headStart'
import { Sisters } from './sister/open'
import { sisterFiler, sisterServer } from './sister/tools'
import { sisterPrompt } from './sister/prompt'
import { sisterHooks } from './sister/harness'
import { SISTER_REFUSED, SISTER_WITHHELD_SECTORS } from '@shared/sister'
import { bootMark, bootNote } from './boot'
import { setLimitMissLog } from './limitText'
import { writeShellEnv } from './shellEnv'
import { setCodexBootFailureLog } from './drivers/codex'
import { setupCgroupSplit, spawnClean } from './childPriority'
import {
  BACKPRESSURE_BYTES,
  countPush,
  currentLag,
  inFlightRequests,
  recordBackpressure,
  recordPeerWake,
  recordSlowRequest,
  isSlowRequest,
  countWorkCall,
  withRequestNotes,
  reportRendererStall,
  noteTicket,
  setBufferedBytes,
  setLaneStats,
  setRunningCount,
  bootStamps,
  setStallLog,
  startStallMonitor,
  sustainedLagMs,
  recordEtaLine,
  recordLoopBlock,
  timed,
  trackRequest,
  noteWindowAsk,
  untrackRequest,
  yieldUntilIdle,
  recordLinkRefusal
} from './stalls'
import { ModelCallLog } from './modelCalls'
import { socketTicket } from './remote/windowTicket'
import { configureHostProfiler, profileHost } from './doctorProfile'
import type { DoctorGetResult } from '@shared/contract'
import { sweepFolds } from './folds'
import { ColdMover, sweepArchive } from './cold'
import {
  orchAnswerAgent,
  orchCheckAgent,
  orchInterruptAgent,
  orchListAgents,
  orchListHosts,
  orchListLimits,
  orchSendToAgent,
  orchSpawnAgent,
  orchWaitForAgent,
  recipePickProblem,
  setCrossHostAgents,
  setBatchOwnerLookup,
  setOrchestrationRegistry,
  setPeerCatalogs,
  farWorkHomeOf,
  readsNow,
  carriesAnyJob,
  jobOfThread,
  narrowedAbove,
  confirmFarDesktop,
  projectJob,
  scopeFactsOf,
  workHomeOfSession,
  workspaceOfSession,
  batchMembershipOf,
  playbookFor,
  farSettleLines,
  rulesFor,
  suppressSettleReports,
  farCatalogView,
  hostCatalogView,
  type CatalogView,
} from './orchestration'
import { PeerCatalogs } from './peerCatalogs'
import {
  appHtmlPreview,
  appHtmlRender,
  appLinksPropose,
  linkedWorkspacesNow,
  appListThreads,
  appReadThread,
  appNoteDecision,
  appPostStatus,
  appAskUser,
  appAskCancel,
  appUpdateNotes,
  appStartThread,
  setAppBridge,
  appBridgeDoctor,
  bridgeCallRefusal,
  workBridgeRefusal,
  workSkillRefusal,
  workAddonArgs,
  setAppCrossHost,
  setAppFleet,
  appListFleetThreads,
  appSearchThreads,
  setAppSkillTools,
  setAppToolsRegistry,
  setAppAddons,
  setAppWork,
  setProjectPlans,
  planThreadsTool,
  planStartCheck,
  startPlanned
} from './apptools'
import { pageGuide } from '@shared/pageKit/guide'
import { roleOfStart, type RolePick } from '@shared/standingRules'
import type { RevealWindow } from './work/reveal'
import { loadWork, type WorkLoader } from './work/load'
/** Work as the loader started it (work/load.ts). */
type MountedWork = ReturnType<WorkLoader['start']>
import { isWorkMethod } from '@shared/work/wire'
import { ONE_KIND_WITHHELD } from '@shared/work/oneKind'
import { carriesJob, fencedSession, protectedBatchThread, workAdmissionFor, workspaceKindOf } from '@shared/work/ids'
import { workProjectRefusal, type WorkProjectFacts } from './workProjectGate'
import type { Caller as WorkCaller } from './work/modules'
import { SkillMaterializer, configureMaterializedSkills } from './skills/materialize'
import { SkillPointers, configureSkillPointers } from './skills/pointers'
import { configureClaudeSkillRoots, personClaudeDir, personClaudeJson } from './skills/claudeRoots'
import { configureRefusedSignIns } from './refusedSignIns'
import { UserServerRules, configureUserServers } from './userServers'
import { hostLoadSampler, hostSlotWatch } from './load/host'
import type { RunningBook } from './running/book'
import { runningBook, runningStop } from './running/host'
import { codexLiveRoots, configureCodexSkills } from './skills/codexSkills'
import { skillTextMap } from './skills/skillText'
import { workspaceForCwd, workspaceOfThread } from './skills/views'
import { SKILL_IMPORT_KEY, importSkills } from './skills/import'
import { skillList, skillRemove, skillWrite, type SkillToolDeps } from './skills/tools'
import type { SkillInput, SkillMeta } from '@shared/contract-skills'
import { ProjectPlans, handleProjectPlan } from './projectPlan'
import { BOOT_HOLD_MS, Batches, STALL_CHECK_MS, batchChildren, batchTally, canLand, farFacts, handleBatch, setBatches, spawnShellStep, stepRunKey } from './batch'
import { PublishRelay } from './publishRelay'
import { WindowsHalf } from './publishWin'
import { ReleaseTrees } from './releaseTree'
import { releaseState } from '@shared/releaseFeed'
import { successorPlan } from './masterSuccessor'
import { Looks, buildAnswer, electronScale, hisNotesOf, hisRowsOf, looks as currentLooks, pressRefusal, previewCallsOf, setLooks } from './looks'
import { NO_MERGE_PREFIX } from './landsNothing'
import { landsNoBranchHere } from './plainFolder'
import type { LandFacts } from '@shared/openedRepos'
import { LOOK_HTML_WIDTH } from '@shared/looks'
import { cleanDesignSystem, detectDesignSystem } from '@shared/designSystem'
import { repoFacts } from './designSystemDetect'
import { hostBoardDigests } from './boardDigest'
import { jobsFor, recordJob } from './eta/jobs'
import { isHisCall, startLedger } from './playbook/ledger'
import { Etas, etas as etasNow, setEtas, TRACK_PAYLOAD_SQL, TRACK_ROWS_MAX, TRACK_ROWS_SQL, type FarState } from './eta/host'
import { hisZone, saidZone, sayZone, workDeskZone } from './zone'
import { StatusSummaries } from './statusSummary'
import { mastersBrief } from './mastersBrief'
import { MastersWatch } from './mastersWatch'
import { runningStep } from '@shared/batchStatus'
import type { MasterBriefs } from '@shared/contract-batch'
import type { EtaBoardResult, ThreadEta } from '@shared/contract-eta'
import { hostBatchTimeline } from './batchTimeline'
import { BatchLog } from './batchLog'
import { gateQueue, lineName } from './gateQueue'
import { STATUS_QUIET_LINE, STATUS_STALE_LINE } from './notesPrompts'
import { StatusWake } from './statusWake'
import { BoardWatch, withoutOutput } from './boardWatch'
import { hasReleaseCheckout, LocalPublish, MacPublish, SigningWatch } from './remote/macPublish'
import { PeerDeploy } from './remote/peerDeploy'
import { PeerPublish } from './remote/peerPublish'
import { macChoice } from './remote/macChoice'
import { hostComputers } from './remote/hostComputers'
import { balanceOn, HOSTS_BALANCE_KEY, HOSTS_HELD_KEY, HOSTS_MARKS_KEY, NO_HOST_SETTINGS, type HostsState, type OrderComputer } from '@shared/hostOrder'
import { ReleaseAnnouncer } from './releaseAnnounce'
import { CodeOffers } from './codeOffer'
import { CodeUpdates } from './codeUpdates'
import { HARNESS_HOST, harnessHostWanted, selfLink } from './codeHarness'
import type { CodeBoot } from '../codeChoice'
import { routeIsSecure, type CodeUpdateStatus } from '@shared/codeUpdate'
import { KeepAwake, KEEP_AWAKE_ENV, type AwakeBlocker, type PowerSourceLike } from './keepAwake'
import { DEFAULT_RULES, withProbedDefaults } from '@shared/rules'
import { DEFAULT_THREAD_DEFAULTS } from '@shared/defaults'
import { DEFAULT_PLAN_SETTINGS } from '@shared/plans'
import type { PlanState, ReviewState } from '@shared/contract'
import { cloneAll, ensureLinked, givenCloneRefusal, NO_GITHUB_SIGN_IN, type EnsureLinkedDeps } from './projectLinks'
import { ghAuthToken, ghRepoClone } from './github'
import { Checkouts, checkoutsList } from './checkouts'
import { gitCheckoutRead, gitFetchKey, gitFetchQuiet, gitPull } from './gitops'
import { githubRepoFromRemote, originRemoteUrl } from './gitRemote'
import {
  blameRange,
  aheadCount,
  branches,
  commit,
  compare,
  fileDiff,
  listFiles,
  log,
  mergeFrom,
  mergeInto,
  push,
  showRef,
  workingTreeChanges
} from './git'
import { configureCommandSkills, listCommands } from './commands'
import { workspaceIcon } from './wsicon'
import { ATTACH_DIR, readAttachment, saveAttachment } from './attachments'
import { attachmentDir, attachmentDirsOf, dataAttachmentsRoot, setAttachmentDirContext, treeAttachmentsRoot, workspaceFolderOf } from './attachmentDir'
import { AttachmentUploads, handleAttachmentUploads, sweepAttachmentRoots, sweepVerdict } from './attachmentUploads'
import {
  closeAllWatchers,
  fsCreate,
  fsDelete,
  fsList,
  fsRead,
  fsRename,
  fsWrite,
  subscribeFileEvents
} from './files'
import { attachDapSocket, connectDap, stopAllDap } from './dap'
import {
  attachLspSocket,
  ensureLsp,
  ideaAcceptEula,
  ideaCheckUpdate,
  ideaEula,
  javaDoctor,
  lspStatus,
  stopAllLsp,
  sweepIdeaWarmState,
  warmIdeaIndexes
} from './lsp'
import { execBroker, killTrackedChildren } from './spawnBudget'
import type { SpawnExecBroker } from './execBroker'
import { fimComplete } from './fim'
import {
  BuildRunner,
  buildTargets,
  detectBuild,
  pullBranch,
  remoteStatus,
  resolveBuildDir
} from './build'
import { closeAllLiveWatchers, onLiveEdit } from './livediff'
import { AnswerParts, carriesBytes, eventsWindowMs, frameJson, profileFor, PushCoalescer, SocketBudget, remoteDeflateOptions, serveResume, sessionEvents, sessionPage, shedMeta } from './wire'
import type { ResumeAsk } from '@shared/resumeAsk'
import { PARTS_HELLO, readAck } from '@shared/answerParts'
import { readOwner, readWindow } from '@shared/windowProof'
import { FocusSet } from './focus'
import { diskOf, HostFactsCollector, pressureSeam } from './hostFacts'
import { LoadMover, setLoadMover } from './loadMover'
import { askedFolder, keptFolder, loadFolder, type MoveWork } from './moveFolder'
import { defaultOrder } from './placement'
import { HOSTS_ORDER_KEY, HostsTable } from './remote/hostsTable'
import { SyncBook } from './remote/syncBook'
import { SyncPolicyBook, SyncPolicyHere, callerOf as policyCallerOf, forwardRefusal } from './remote/syncPolicy'
import { FleetWantsBook } from './fleet/wants'
import { Converge, type DocketPort } from './fleet/converge'
import type { FleetWants } from '@shared/fleetWant'
import { hereRefusal, type SyncPolicyKind } from '@shared/syncPolicy'
import { SetupRuns } from './devices/setup/run'
import { launchAnswer, onSetupLink, takeSetupLink } from './devices/setup/launchLink'
import type { SetupRun } from '@shared/setupRun'
import { bulkKey, CANCEL_REFUSED, LaneCancelled, LaneGate, laneOf, type Lane } from './lane'
import { withRequestSignal } from './requestSignal'
import { ListChangeLog } from './listChanges'
import { LaunchMirror } from './launchMirror'
import { chainRestart, type RemoteRestart } from './remote/restarts'
import { peerDelay, peerDelayMs } from './peerDelay'
import type { WireProfile } from '@shared/wire'
import { originAllowed } from './originAllowed'

/** A code workspace is a folder the caller names; only a Work workspace has none to name. */
function requireWorkspacePath(path: string | undefined): string {
  if (path === undefined) throw new Error('workspace.create needs a path')
  return path
}

/** Who a socket's request is from, as Work's modules read it (work/modules.ts `Caller`). */
function workCaller(principal: Principal): WorkCaller {
  // A bare local socket is held to what a reader and operator may ask (localCaller.ts), so no pillar's `mustBePerson` takes it for him.
  if (principal.kind === 'local') return { kind: 'local', caps: actingCaps(principal), ...(bareLocal(principal) ? { bare: true } : {}), ...(principal.thread !== undefined ? { fromThread: true } : {}) }
  return {
    kind: 'remote', caps: principal.caps, keyId: principal.keyId, client: principal.client, audience: principal.audience, via: principal.via,
    ownerPress: !principal.via && writtenByOwner(userTextByOf(principal)) && !principal.caps.includes('device') && !principal.caps.includes('pending'),
    ownerLane: !!principal.via && (principal.farCaller === 'giver' || !!(principal.ownLane && principal.provedEnv))
  }
}

/** Which rows are Work's, for the gate that keeps code settings off a Work project (workProjectGate.ts). */
function workFactsOf(registry: SessionRegistry): WorkProjectFacts {
  const workWorkspace = (workspaceId: string): boolean => {
    const workspace = registry.listWorkspaces().find((w) => w.id === workspaceId)
    return !!workspace && workspaceKindOf(workspace) === 'work'
  }
  return { workWorkspace, workProject: (projectId) => workWorkspace(registry.getProject(projectId)?.workspaceId ?? '') }
}

/** The session an app.* call claims to be from — must actually exist. */
function callerOf(registry: SessionRegistry, sessionId: string): SessionMeta {
  const caller = registry.get(sessionId)
  if (!caller) throw new Error(`unknown session: ${sessionId}`)
  return caller
}

/** file.read is fenced to app-managed directories: project working trees
 *  (plan docs live there) and workspace roots (reports and angle files live
 *  there — for a worktree project that is outside its cwd). */
function readAllowedFile(registry: SessionRegistry, path: string): string | null {
  const abs = resolve(path)
  const roots = [
    ...registry.listProjects().map((p) => p.cwd),
    ...registry.listWorkspaces().map((w) => w.path)
  ]
  if (!withinRoots(abs, roots)) throw new Error('path outside app-managed directories')
  try {
    return readFileSync(abs, 'utf8')
  } catch {
    return null // not written yet — the plan view polls until it exists
  }
}

/**
 * The server. Runs inside Electron's main process (T3 runs it as a separate
 * process — that split is a later milestone, which is why the renderer talks
 * WebSocket and not IPC: the transport already assumes the server could be
 * anywhere, including a remote machine for the future mobile client).
 *
 * Localhost-only, dynamic port.
 */

export interface RunningServer {
  port: number
  /** What `ui.open` hands to this computer's windows (uiOpen.ts): set by the main process once a window can open things. */
  uiOpen: { set(opener: UiOpener | null): void }
  /** This app's own window mounted its app shell (windows.ts): one of the two signs a code-only update started (codeUpdates.ts). */
  codeWindowMounted: () => void
  /** This machine woke from sleep: its links to its saved hosts are asked now (remote/peerWake.ts). */
  woke: () => void
  /** Continue a validated macOS activity as the local user through the same Work route. */
  revealLocal(params: RevealParams): Promise<void>
  /** The Work switch, for the main process's capture key (src/main/capture.ts): off, and never on, when Work could not come up. */
  workSwitch: { enabled(): boolean; onChange(fn: () => void): () => void }
  /** This server's stable identity (<userData>/environment.json). */
  environmentId: string
  /** Serve the contract on a socket that already authenticated as `principal`. */
  attach: (ws: WebSocket, principal: Principal) => void
  /** A thread someone is looking at (session.focus on any socket), its subagents
   *  or a focused master's batch (focus.ts): the scheduler's `focused` hook. */
  isInteractive: (sessionId: string) => boolean
  /** Keys, pairings, sessions and tickets for the fixed port (remote/auth.ts). */
  remoteAuth: RemoteAuth
  /** The fixed port's listener, or null while remote access is off. */
  readonly remote: RemoteListener | null
  /** Settles once the boot's owner browser endpoints are published (remote/restarts.ts); the boot does not wait for it. */
  remotePublished: Promise<void>
  /** Live video (video/): the relay that joins a viewer to a feed, and where a source is added. */
  video: { relay: VideoRelay; rpc: VideoRpc }
  /** Computer use's RPC (computer/rpc.ts): who is driven where, which a test hands rows of its own (`setBox`). */
  computer: { rpc: ComputerRpc }
  registry: SessionRegistry
  store: Store
  gateway: Gateway
  /** Optional off-host relay; the notifier sends notices through this client. */
  hub: HubClient | null
  /** Thread transitions as notices (needs_you, finished, failed, stuck); subscribe with onNotice. */
  notifier: Notifier
  /** The shared Aliax accounts poll; the embedded Aliax pages nudge it after a change. */
  accounts: AccountsService
  /** The app's notes, so a proof can seed one in-process. */
  notes: Notes
  /** Account ownership and sync with the hosts this machine holds admin keys for (remote/accountSync.ts). */
  accountSync: AccountSync
  /** The project linker over this host's peer links (remote/projectLinks.ts); `statusAll()` for a surface. */
  projectLinker: ProjectLinker
  /** What this host runs: the hello's `build` (buildInfo.ts). */
  build: BuildFacts
  /** Master's release number from GitHub (deployDrift.ts); `focus()` when a window comes forward. */
  masterRelease: MasterReleaseWatcher
  /** This computer's facts (hostFacts.ts); `focus()` when a window comes forward. */
  hostFacts: HostFactsCollector
  /** The Mac bridge (remote/macBridge.ts); a proof seeds calls through it (TEMP_CODE_E2E_SEED). */
  macBridge: MacBridge
  /** What the desktop paints at boot before any socket is up (launchMirror.ts). */
  launchMirror: LaunchMirror
  /** The box side of the relay (remote/relay.ts): the relayed hosts' presence and the phones' lanes. */
  relay: HostRelay
  /** The host side of the relay (remote/relayServe.ts): lanes this host serves for a carrier. */
  relayServer: RelayServer
  /** This host's screen and power state (src/main/presence.ts). */
  presence: PresenceSource
  /** A stored agent page of a thread on `host`, over the peer link; null when the host has no such page. */
  remotePage: (host: string, sessionId: string, pageId: string) => Promise<string | null>
  /** A slice of a media file on `host` by its token, over the peer link; null when the host has no such token. */
  remoteMedia: (host: string, token: string, offset: number, length: number) => Promise<MediaRange | null>
  /** The master threads' batch engine (batch.ts); proofs seed a row through `seedRow`. */
  batches: Batches
  /** Every linked host's masters for the menu bar item (mastersWatch.ts); src/main/tray.ts starts and stops it. */
  masters: MastersWatch
  /** Who watches this machine's windows from elsewhere, and his Stop: the menu bar's mark (src/main/tray.ts). */
  watchers: Pick<VideoPublisher, 'watchers' | 'onWatchers' | 'stop'>
  /** The thread resources ledger (threadResources.ts); proofs record rows through `record`. */
  resources: ThreadResources
  /** The devices hub (devices/hostDevices.ts), over the `devices` option's gatherer. */
  hostDevices: HostDevicesHub
  /** Servers on this host (servers/host.ts): the app ends its service before a full update, and proofs ask it as a thread. */
  servers: ServersHost
  /** The project plans (projectPlan.ts); proofs pin and link through it. */
  projectPlans: ProjectPlans
  close: () => Promise<void>
}

let firstListMarked = false
/** Read once: a slow remote peer for the launch-mirror proof (peerDelay.ts). */
const PEER_DELAY_MS = peerDelayMs()
/** How long after the start the host looks for masters' pages never filed. */
const OLDER_PAGES_MS = 30_000
/** WS requests slower than this land in the boot log. */

/**
 * TEMP_CODE_DROP_ANSWERS=method:count[,method:count], isolated instances
 * only (TEMP_CODE_USER_DATA): the first `count` answers to `method` are
 * never sent, so a proof can drive a client through a lost response
 * (scripts/e2e-accounts-sync.ts, the takeover whose confirm answer drops).
 * TEMP_CODE_FAIL_ANSWERS, the same shape: those requests are answered with
 * an error (the phone's catalog retry and its "Couldn't load models").
 * Both live in answerSeams.ts.
 */

/** TEMP_CODE_OAUTH_BROWSER=follow: the browser an isolated instance does not have. The authorize URL's redirect is followed to the loopback callback. */
async function followSignIn(url: string): Promise<void> {
  const res = await fetch(url, { redirect: 'manual' })
  const location = res.headers.get('location')
  await res.body?.cancel().catch(() => {})
  if (location) await (await fetch(location)).body?.cancel().catch(() => {})
}

export async function startServer(
  dbPath: string,
  options: {
    dataDir?: string
    /** The data dir is the prod one (processGuard.ts isProdData): its guard sweeps orphans no instance marked. */
    prodData?: boolean
    /** This instance is isolated and reads the installed app's vault (addons/addonGrants.ts `borrowsVault`): it never removes an add-on's grant. */
    borrowedVault?: boolean
    appPath?: string
    claimShim?: boolean
    /** The fixed port's override (tests: 0 for an ephemeral port). Absent: TEMP_CODE_REMOTE_PORT, else the settings. */
    remotePort?: number
    /** This host has a desktop of its own (video/access.ts `mayWatch`). Absent: a Mac or a PC that is not headless, never a Linux host (`personsDesktop`). A test says which. */
    desktop?: boolean
    /** This boot's secret for the app's own windows (src/main/windowSecret.ts), from the main process's memory alone. Absent: no local socket is his window (a headless host). */
    windowSecret?: string
    /** An isolated copy's owner key (src/main/ownerKey.ts): what a proof's script says on the local socket to press as the owner there. Absent on every host that runs on his own data. */
    ownerKey?: string
    /** Whether the operator's door stands open (localCaller.ts `operatorState`). Absent: asked of the file, on a headless host alone. A test says. */
    operator?: () => boolean
    /** This host runs on an isolated copy, never his own data (src/main/ownerKey.ts `hisOwnData`): a deploy's trial, a proof, a dev instance. */
    copy?: boolean
    /** How this app reaches its Servers service (servers/launch.ts); absent, Servers is not set up here. */
    servers?: ServiceRuntime
    revealWindow?: RevealWindow
    /** The tempcode-asset:// handler, so `/asset/*` on the fixed port can mirror logos, media and agent pages. */
    assets?: (request: Request) => Promise<Response>
    /** Read master's release.json from GitHub on the updater's cadence (deployDrift.ts): the Mac, never a headless host or a test. */
    watchMaster?: boolean
    /** Open the upstream socket an account's next request will ride (preconnect.ts) while the gateway runs in this process; its own process pre-connects its own pools. */
    preconnect?: (provider: string, account: string | null) => void
    /** Run the gateway's byte path in a utility process of its own (gatewayHost.ts); in this process when absent (tests, the in-process proofs). */
    spawnGatewayChild?: SpawnGatewayChild
    /** Run every downstream MCP server of the add-on registry in a utility process of its own (addons/addonHost.ts); absent (tests, the in-process proofs), no add-on runs here. */
    spawnAddonHost?: SpawnAddonHost
    /** The fetch an add-on sign-in and its values' probe ride (aliax's upstream().fetch); the global fetch when absent. */
    addonFetch?: (input: string, init?: RequestInit) => Promise<Response>
    /** Open a URL in the person's browser (shell.openExternal): a host without it, or headless, signs no add-on in. */
    openExternal?: (url: string) => Promise<void>
    /** Run every helper child (git, gh, ps, ss, lsof) from the exec broker's utility process (execBroker.ts); in this process when absent (tests, the in-process proofs). */
    spawnExecBroker?: SpawnExecBroker
    /** This app's updater (update.ts selfUpdate): fetch a version just published, by this host's Publisher or on a peer's word. The installed Mac app only. */
    selfUpdate?: (version: string) => Promise<SelfUpdateOutcome>
    /** Code-only updates (codeUpdates.ts): what boot.ts picked for this launch, and where the update row hears the status. The installed Mac app only; absent, this host takes none. */
    code?: { boot: CodeBoot | null; onStatus: (status: CodeUpdateStatus) => void }
    /** Open at login and keep running (src/main/keeper.ts): the installed app's login agent. Absent, this host offers none. */
    keeper?: { state(on: boolean): KeeperState; apply(on: boolean): KeeperState }
    /** This app's updater for an update without a click (update.ts `updater`, server/updateIdle.ts); absent headless. */
    updater?: UpdaterPort & { onChange(fn: () => void): () => void }
    /** A Docket window is in front (an idle install waits while he is at it with Docket in front). */
    docketInFront?: () => boolean
    /** The local devices gatherer, in place of the `isMacHost()` pick: a proof injects a fake on Linux (scripts/ios-client-test-server.ts); null for none. */
    devices?: MacDevices | null
    /** This host's screen and power state for the relay (src/main/presence.ts); default unknown/awake, never changing. */
    presence?: PresenceSource & { set?: (patch: Partial<Pick<MacPresence, 'screen' | 'power'>>) => MacPresence }
    /** Proof seam (scripts/compare-computer-words.ts): pin a computer call's app query to a scratch pid; the app never sets it. */
    computerResolveApp?: (query: string) => AppRef | null
    /** The person's idle time without computer use's own session input (src/main/personIdle.ts); absent (headless) leaves the session tier refused. */
    personIdle?: PersonIdleSource
    /** One plain line for him as a system notification (the night's red computer proofs, nightProofs.ts). */
    tell?: (words: string) => void
    /** The display-sleep assertion and the power source (keepAwake.ts), from main on a Mac with a desktop; absent, this host only tells its peers. */
    keepAwake?: { blocker: AwakeBlocker; power: PowerSourceLike }
    /** Work's code loads only once this settles (index.ts: the first window up, unless Work is on here); at once when absent. */
    workAfter?: Promise<void>
    /** The machine this install runs on, read at launch (src/main/hardwareId.ts, remote/environment.ts `loadEnvironment`), and the signed bundle's version; absent (a test, an in-process proof), peer.register says none. */
    machine?: { said: HardwareSaid | null; copied: boolean; bundle?: string }
    /** A host refused this computer's registration as another computer's (`identity-held`): the app asks the copy's choice (src/main/copyChoice.ts). */
    identityHeld?: (host: string, words: string) => void
    /** `tc-local identity.own`: environment.json takes this machine's stamp (remote/environment.ts `takeIdentity`). */
    ownIdentity?: () => { was: string | null; now: string } | null
  } = {}
): Promise<RunningServer> {
  bootMark('server-start')
  // First, before any helper runs: from here on no git, gh or ps forks from this process.
  if (options.spawnExecBroker) execBroker.install(options.spawnExecBroker)
  // Work's code is loaded behind a guard (work/load.ts): a pillar or a package it needs that throws while it loads
  // is left out and named, and this boot goes on. It starts loading at once while Work is on for this host; else
  // once `workAfter` settles (index.ts: the first window up), so its compile never holds the window's first paint.
  let work: MountedWork | null = null
  let closing = false
  const workLoading = (options.workAfter ?? Promise.resolve()).then(() => loadWork())
  let workLoader: WorkLoader | null = null
  /** What boot itself loads of Work's files waits for that load: under the tests' module runner two loads into one cycle of Work's modules, each holding a file the other waits for, never end (every test that boots this server hung). */
  const besideWork = <T>(load: () => Promise<T>): Promise<T> => workLoading.then(load)
  const db = openDb(dbPath)
  bootMark('db-open')
  // WAL checkpoints of both files run on a worker's own connection; the
  // writer keeps a 10,000-frame backstop and takes the work back if the
  // worker dies (dbWorkers.ts).
  const checkpointWorker = startCheckpointWorker(db, dbPath)
  // Session search runs on a read-only connection in a second worker; the
  // writer opened WAL first, so the -shm file the read-only open needs is there.
  const reader = new EventReader(dbPath)
  const store = new Store(db, { reader })
  bootMark('store')
  // Model tests' tables, and the trial mark loaded before the registry reads a row (modelTests/fence.ts).
  const testStore = new TestStore(db)
  loadTrialMarks(testStore.trialMarks(), (sessionId, mark) => testStore.setTrialMark(sessionId, mark))
  // The fixed port behind the tunnel (remote/listener.ts). An env override
  // beats the settings so a dev instance never fights the installed app
  // for 7677; '0' turns it off.
  let remote: RemoteListener | null = null
  /** The port to listen on, or null for off: the option or the env var
   *  override the PORT (0 in the env turns it off); remote.enabled applies either way. */
  const remotePortWanted = (): number | null => {
    const settings = readRemoteSettings(store)
    if (!settings.enabled) return null
    if (options.remotePort !== undefined) return options.remotePort
    const env = process.env.TEMP_CODE_REMOTE_PORT
    if (env === undefined) return settings.port
    const n = Number(env)
    return Number.isInteger(n) && n > 0 && n < 65536 ? n : null
  }
  const peerBrowserEndpoints = new PeerBrowserEndpoints(store)
  const browserPeerConnections = new Set<number>()
  const ownerBrowserEndpoints = new OwnerBrowserEndpoints()
  const browserPeerIds = () => {
    const outbound = listEnvironments(store).map((e) => e.id)
    const inbound = [...new Set([...peerCalls.registeredIds(), ...hostRelay.hosts().map((e) => e.environmentId)])]
      .filter((id) => deviceBindings.mayRoute(id))
    return { outbound, inbound }
  }
  const localBrowserEndpoints = () => readLocalTempCodeOrigins(store, remotePortWanted(), remote?.port)
  const tempCodeOrigins = () => {
    const { outbound, inbound } = browserPeerIds()
    return { ...readTempCodeOrigins(store, remotePortWanted(), remote?.port), ...peerBrowserEndpoints.snapshot(outbound, inbound) }
  }
  function exchangeBrowserEndpoints(direction: 'inbound' | 'outbound', id: string, endpoints?: BrowserEndpoints) {
    if (endpoints) peerBrowserEndpoints.receive(direction, id, endpoints)
    return { ack: true as const, browserEndpoints: ownerBrowserEndpoints.current }
  }
  const environmentId = loadEnvironmentId(options.dataDir ?? dirname(dbPath))
  // Which machine registers under each id, and what a host this one registers with said of its own (remote/peerIdentity.ts).
  const peerIdentities = new PeerIdentities({
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    settingsWithPrefix: (prefix) => store.settingsWithPrefix(prefix)
  })
  const identityNotice = new IdentityNotice()
  // This computer's one name (hostLabel.ts): his choice from the store now, the Computer Name once scutil answers.
  setChosenHostName(store.getSetting(HOST_NAME_KEY))
  void loadSystemName()
  if (options.machine?.copied) console.log(`[identity] environment.json holds another machine's stamp: this data was made on another computer`)
  // What this host runs, said in every hello; and master's number, so the
  // renderer can mark a host that is behind (src/shared/deployDrift.ts).
  // `build.version` is also what this host says of itself everywhere below: under a code-only update it is the
  // staged code's, where the number baked into its out/ is its parent's (buildInfo.ts).
  // A worker is known before anything asks who is home (src/main/worker.ts).
  if (readWorker({ dataDir: options.dataDir ?? dirname(dbPath), getSetting: (key) => store.getSetting(key) })) console.log('[worker] this host is a worker: home to nothing')
  const build = buildFacts(options.appPath)
  const localSinks = new Set<(push: ServerPush) => void>()
  const masterRelease = new MasterReleaseWatcher({
    onChange: (master) => {
      for (const sink of localSinks) sink({ push: 'deploy-master', master })
    },
    log: (line) => console.log(line)
  })
  if (options.watchMaster) masterRelease.start()
  const checkpoints = new CheckpointStore(join(options.dataDir ?? dirname(dbPath), 'checkpoints'))
  /** Each socket's `checkpoint-changed` filter: frames for the threads it subscribed to. */
  const checkpointSinks = new Set<(sessionId: string, push: ServerPush) => void>()
  // Undo checkpoints from the host's own turns: armed at every send, written
  // when a turn settles, in the thread's cwd (checkpointTurns.ts).
  const checkpointTurns = new CheckpointTurns({
    store: checkpoints,
    session: (id) => checkpointRow(id, (each) => store.getSession(each)),
    listTracked,
    inHeadMany,
    push: (id, push) => {
      const sessionId = checkpointThread(id)
      for (const sink of checkpointSinks) sink(sessionId, { ...push, sessionId })
    }
  })
  // The repos a thread opened keep theirs beside it (checkpointRepos.ts).
  const repoCheckpoints = new RepoCheckpoints(checkpointTurns, checkpoints, (id) => store.getSession(id))
  // Read before the registry puts a cut turn's row back to rest.
  void repoCheckpoints.cut(store.sessionsIn(IN_TURN_STATUSES))
  const registry = new SessionRegistry(store)
  // From before the scheduler's first look: a thread started ahead of the boot resume would be taken for one the stop cut.
  const bootResumed = registry.scheduler.holdForBoot(BOOT_HOLD_MS)
  const awayHistory = createAwayHistory(db, reader, environmentId, store, registry)
  const reviewPins = createReviewPins(db, environmentId, store, registry)
  // The titles html_render calls gave their pages, for the pages a thread files (docs/agents/resources.md).
  const madeTitles = createPageTitles(db)
  // An agent app's update on his press, held on Windows while its threads hold the binary (K2).
  const heldUpdates = new HeldUpdates({
    platform: process.platform,
    busy: (provider) => registry.appBusy(provider),
    release: (provider, paused) => {
      registry.putDownApp(provider, paused)
      retireWarm(provider, 'an update on Windows:')
    },
    pause: async (ids) => void (await Promise.allSettled(ids.map((id) => registry.pauseRun(id)))),
    resume: async (ids) => void (await Promise.allSettled(ids.map((id) => registry.resumePausedRun(id)))),
    update: (provider, before) => updateProvider(provider, { before }),
    row: async (provider) => (await runDoctor({ updates: true }))[provider]!
  })
  // The limit resumer looks at nothing until the boot resumer has claimed its threads (startLimitResumer, below).
  registry.resumer.hold()
  bootMark('registry')
  const workProjectFacts = workFactsOf(registry)
  // The threads people are looking at (session.focus), widened to their
  // subagents and a focused master's batch: their requests and pushes go first.
  /** The local sockets (this machine's own windows) that name a focused thread. */
  const deskFocus = new Set<number>()
  const focus = new FocusSet({ parentOf: (id) => registry.parentOf(id), masterOf: (id) => registry.masterOf(id) })
  // A send on a thread someone is looking at is admitted over the running cap (scheduler.ts).
  registry.scheduler.focused = (id) => focus.isInteractive(id)
  // The bulk lane, one per host: polls and walks wait while the loop lags (lane.ts).
  const laneGate = new LaneGate()
  setLaneStats(() => laneGate.stats())
  // Fold old rows for the same real folder before seeding workspace defaults.
  registry.foldWorkspaces()
  // The temp-code workspace's default preamble, seeded once (projectPreamble.ts).
  seedHousePreamble(store)
  migrateHousePreamble(store)
  // The project plan's pin, ticks and milestone links (projectPlan.ts).
  const projectPlans = new ProjectPlans(store, {
    getProject: (id) => registry.getProject(id),
    rootsOfProject: (id) => store.rootsOfProject(id),
    getSession: (id) => registry.get(id)
  })
  setProjectPlans(projectPlans)
  const launchMirror = new LaunchMirror(db)
  // The add-on registry and the skills store: one copy, on the box (remote/storeSync.ts below).
  const addonStore = new AddonStore(db)
  const skillStore = new SkillStore(db)
  registry.onWorkspaceDeleted((workspaceId) => {
    addonStore.dropWorkspace(workspaceId)
    skillStore.dropWorkspace(workspaceId)
  })
  const storePush = storePushes(addonStore, skillStore)
  // The list change log a client's launch mirror resumes from (`session.changes`).
  const listChanges = new ListChangeLog()
  registry.onMeta((m) => listChanges.changed(m.id))
  registry.onRemoved((ids) => listChanges.removed(ids))
  // The file viewer's media host serves only files under these roots, and
  // names this host on every URL so another host's desktop reads from here.
  setMediaHost(environmentId)
  setMediaRoots(() => [
    ...serverMediaRoots({
      projects: registry.listProjects().map((p) => p.cwd),
      workspaces: registry.listWorkspaces().map((w) => w.path),
      attachments: dataAttachmentsRoot()
    }),
    // Work's media pillar's proxies and stills (work/media/store.ts)
    workMediaRoot(options.dataDir ?? dirname(dbPath))
  ])
  // The computer history's pictures are the person's windows (computer/history.ts): no media URL serves them and no
  // remote request names them, whatever root a workspace adds; this desktop reads them by `computer.history.step`.
  const computerHistoryRoot = historyRoot(join(options.dataDir ?? dirname(dbPath), 'computer'))
  setMediaDenied(() => [computerHistoryRoot])
  setSearchDenied(() => [computerHistoryRoot])
  /** What his own desktop may not read past the roots (remote/ownerReads.ts): keys, sign-ins, the app's data. */
  const ownerReadRules = { home: homedir(), dataDir: options.dataDir ?? dirname(dbPath) }
  const isOwnerSecret = (real: string): boolean => ownerSecret(real, ownerReadRules)
  // What the page of an HTML file may read, and whether it may use the web (pageFiles.ts). A job with its own rules
  // keeps its files to itself: its folders, its projects and, on a computer that holds it, the places others open.
  setPageRules({
    // A job's folder is no project: a page saved there reads its own folder, never the job's other files.
    projects: () => [...registry.listProjects().map((p) => p.cwd), ...registry.listWorkspaces().filter((w) => w.kind !== 'work').map((w) => w.path)],
    secret: isOwnerSecret,
    holds: (real) => ownerHolds(real, ownerReadRules),
    walled: async (real) => {
      const jobs = registry.listWorkspaces().filter((w) => ONE_KIND_WITHHELD.includes(w.sector ?? ''))
      if (!jobs.length) return false
      const ids = new Set(jobs.map((w) => w.id))
      const folders = [...jobs.map((w) => w.path), ...registry.listProjects().filter((p) => p.workspaceId && ids.has(p.workspaceId)).map((p) => p.cwd)]
      if (insideRealRoots(real, folders.filter(Boolean))) return true
      const { placeShared } = await import('./work/files/policy')
      return placeShared({ db, host: environmentId, dataDir: options.dataDir ?? dirname(dbPath) }, real)
    }
  })
  /** What a remote key may name by path (remote/fence.ts): the media
   *  roots plus the work root new workspaces go under — unless that is the
   *  bare home directory, which no key gets to browse. */
  const managedRoots = (): string[] => {
    const work = workRoot(store)
    return [
      ...registry.listProjects().map((p) => p.cwd),
      ...registry.listWorkspaces().map((w) => w.path),
      ...(work.root !== work.home ? [work.root] : []),
      // A thread with no project or workspace keeps its uploads here.
      dataAttachmentsRoot()!,
      // Files fetched from the Mac for a thread with no project or workspace (macBridgeLanding.ts).
      macBridgeLandingRoot(options.dataDir ?? dirname(dbPath))
    ]
  }
  /** What a remote key may name by path: the managed roots, and each Word file's kept document alone, as it was
   *  reached in the workspace's folder before the hidden Word store took it (work/files/wordStore.ts). Nothing else
   *  of the store or the app's data; the Mac bridge's roots stay `managedRoots`, without them. Read through Work's
   *  guarded loader (work/load.ts `keptDocs`), so the host imports nothing of Work's files pillar. */
  const remoteRoots = (): string[] => [...managedRoots(), ...(workLoader?.keptDocs(db, options.dataDir ?? dirname(dbPath)) ?? [])]
  // Each thread's uploaded attachments (attachmentDir.ts): under its project
  // cwd, else its workspace path, else <userData>/attachments.
  setAttachmentDirContext({
    session: (id) => store.getSession(id),
    projectCwd: (id) => store.getProject(id)?.cwd,
    workspacePath: (id) => registry.listWorkspaces().find((w) => w.id === id)?.path,
    repoJob: (id) => {
      const row = store.getSession(id)
      return row && row.scope !== 'work' && carriesJob(row) ? (projectJob(scopeFactsOf(registry), row)?.id ?? null) : undefined
    },
    dataDir: options.dataDir ?? dirname(dbPath)
  })
  // TEMP_CODE_ATTACHMENT_TTL_MS: a proof's short expiry (scripts/e2e-attachments.ts); the sweep then runs at a tenth of it.
  const uploadTtl = Number(process.env.TEMP_CODE_ATTACHMENT_TTL_MS) || undefined
  const uploads = new AttachmentUploads({
    dirFor: (sessionId, into) => (into === 'workspace' ? workspaceFolderOf(sessionId) : null) ?? attachmentDir(sessionId),
    store,
    ...(uploadTtl ? { ttlMs: uploadTtl, sweepEveryMs: Math.max(100, Math.floor(uploadTtl / 10)) } : {})
  })
  registry.onRemoved((ids) => uploads.dropSessions(ids))
  /** Every per-tree attachments root plus the userData one: what the retention sweep walks. */
  const attachmentRoots = (): string[] => [
    ...registry.listProjects().map((p) => treeAttachmentsRoot(p.cwd)),
    ...registry.listWorkspaces().map((w) => treeAttachmentsRoot(w.path)),
    dataAttachmentsRoot()!
  ]
  writeShellEnv(options.dataDir ?? dirname(dbPath))
  setLimitMissLog(join(options.dataDir ?? dirname(dbPath), 'logs'))
  setCodexBootFailureLog(join(options.dataDir ?? dirname(dbPath), 'logs'))
  // Inert unless root delegated the service's cgroup (childPriority.ts); Linux only.
  setupCgroupSplit()
  const logDir = join(options.dataDir ?? dirname(dbPath), 'logs')
  setStallLog(logDir)
  const modelCalls = new ModelCallLog(logDir)
  configureHostProfiler(logDir)
  setRunningCount(() => registry.runningCount())
  const stopStallMonitor = startStallMonitor()
  // What the main thread waits in when its loop stops (loopWatch.ts): the stall log's `loop-blocked … in <syscall>` line;
  // and the watchdog: what the main thread does while its loop is still stopped, and on the box's service a restart
  // by systemd after two minutes of it (`watchdogFor`).
  const dog = watchdogFor({ prodData: !!options.prodData, headless: isHeadless(), env: process.env })
  // A packaged app's fuses turn the inspector's signal off, so its watchdog reads no stack by SIGUSR1; Electron sets
  // `defaultApp` only when it runs an unpacked app (the box's service, a dev build), which keeps the stack.
  const stopLoopWatch = startLoopWatch(recordLoopBlock, dog ? { watchdog: { file: join(logDir, 'stalls.log'), kill: dog.kill, signalStack: (process as { defaultApp?: boolean }).defaultApp === true } } : {})
  registry.checkpoints = repoCheckpoints
  registry.onEvent((row) => void repoCheckpoints.observe(row))
  const offCheckpointEdits = onLiveEdit((push) => void repoCheckpoints.liveEdit(push))
  // What every host's gateway has seen of each account's rate limits: the
  // routing score reads it, the chip's bars show it, and a 429 re-picks at once.
  const headroom = new HeadroomStore({
    environmentId,
    file: join(options.dataDir ?? dirname(dbPath), 'headroom.json'),
    onThrottle: (service, account, event) => {
      console.log(`[gateway] ${service}: ${account} answered ${event.status}; out of new picks until ${new Date(event.until).toISOString()}`)
      accounts.nudge()
      accountSync.pushHeadroomSoon()
    },
    log: (line) => console.log(`[headroom] ${line}`)
  })
  // A computer set up from the giver (devices/given.ts), built below once the device identity is: until then nothing here is given.
  let given: GivenComputer | null = null
  // Made later in boot; the peer pushes reach them through these.
  let setupLinksRef: SetupLinks | null = null
  // This host's Google accounts agy refused, once the sign-in service below exists.
  let agySignedOutRows = (): string[] => []
  let giverDevicesRef: GiverDevices | null = null
  let giverRekeysRef: GiverRekeys | null = null
  let rekeyHereRef: RekeyHere | null = null
  const accounts = new AccountsService({
    load: (provider) => registry.liveLoad(provider),
    lastAnswer: (sessionId) => store.lastAnswer(sessionId),
    homes: () => accountSync.homes(),
    peers: () => peers.states(),
    headroom: () => headroom,
    // Its paused or dropping given rows stay out of routing; the Accounts page's one line.
    held: (provider) => given?.held(provider) ?? [],
    given: () => given?.snapshotLine(),
    agySwitch: () => registry.limitSettings().agySwitch,
    // A Google account agy refused stays out of every pick until it signs in again.
    agyOut: () => agySignedOutRows()
  })
  registry.limits = accounts
  // A Muse thread's `muse serve` reads its config from a dir of its own under
  // the app's data, one per account and skills scope (museConfigDirs.ts), the
  // login filled from the vault; the old per-account dirs go at boot.
  configureMuseDirs({
    root: join(options.dataDir ?? dirname(dbPath), 'muse-accounts'),
    readBlob: (account) => vault.readSecret('muse-code', account),
    saveBlob: (account, blob) => vault.saveSecret('muse-code', account, blob),
    accounts: () => vault.profiles('muse-code').map((p) => p.name),
    log: (line) => console.log(line),
    givenTag: (account) => given?.givenTag(account) ?? null
  })
  try {
    migrateMuseDirs()
  } catch (err) {
    console.warn(`[muse] the old config dirs were not migrated: ${err instanceof Error ? err.message : String(err)}`)
  }
  // An Antigravity thread's `agy acp` keeps its state in a profile folder per
  // Google account (antigravityProfiles.ts); agy is looked for first where
  // the person's setting names it (binaries.ts resolveAgyBinary).
  configureAntigravityProfiles({ root: join(options.dataDir ?? dirname(dbPath), 'antigravity-accounts') })
  configureAgyPath(() => store.getSetting('antigravity.binaryPath'))
  // Open at login and keep running: the setting as stored is carried out at every start, so a moved app rewrites its agent.
  // On by default only on one of his own computers joined by setup link (the giver's manifest says `own`).
  const updateIdleSetting = (): boolean => updatesWhenIdle(store.getSetting(UPDATE_IDLE_KEY), storedKind(store) === 'own' ? 'own' : null)
  const keeperSetting = (): boolean => keeperOn(store.getSetting(KEEPER_KEY), storedKind(store) === 'own' ? 'own' : null)
  try {
    options.keeper?.apply(keeperSetting())
  } catch (err) {
    console.warn(`[keeper] the setting was not carried out: ${err instanceof Error ? err.message : String(err)}`)
  }
  // Its Google sign-in and sign-out (antigravitySignIn.ts): agy's own login, its link to the asking window, the code back to it.
  // A new sign-in has its models probed (the linked hosts hear the rows) and its quota read.
  const agySignIn = antigravitySignIn((slot) => {
    void probeCatalogOf('antigravity').then(() => rulesSync.catalogChanged())
    void agyUsage.read(slot)
  })
  // Each account's quota from `agy usage --json`, at most every five minutes a profile (antigravityUsage.ts).
  const agySignedOut = (slot: string): void => {
    agySignIn.markSignedOut(slot)
    accounts.nudge()
  }
  const agyUsage = antigravityUsage({ signedOut: agySignedOut, changed: () => accounts.nudge() })
  registry.agySignedOut = (account) => agySignedOut(agySlotOf(account))
  agySignedOutRows = () => agySignIn.signedOutSlots().map((slot) => antigravityRowName(slot, environmentId))
  agyUsage.start()
  // An account gone from the vault explains a thread's 401 outright; with
  // no snapshot yet the host cannot say either way.
  registry.accountKnown = (provider, name) => {
    const profiles = accounts.snapshot().providers[provider]?.profiles ?? []
    return profiles.length === 0 ? null : profiles.some((p) => p.name === name)
  }
  // The registry asks at turn start and composer focus; the gateway sends it where its pools live.
  registry.preconnect = (provider, account) => void runningGateway()?.preconnect(provider, account)
  // The main process's own links to the hosts this machine shares accounts
  // with, and the sync over them (thread V). The core's vault hooks reach the
  // sync through accountSyncHooks (aliax.ts configured the core before this).
  // The relay, this host's side (remote/relayServe.ts, docs/box.md "The relay"):
  // lanes a carrier (the box) opens for its phones and bots, served by this
  // host's own attach(), and this host's presence published on every link.
  const presence = options.presence ?? new MacPresenceWatcher({ initial: { screen: 'unknown', power: 'awake' } })
  // This computer's facts (hostFacts.ts), sent with its presence when a part moved; read on the running cap's own
  // 15 s memory read, started below once the cap is up.
  let screenDriveRef: ScreenDrive | null = null
  // An update draining here before its restart (updateDrain.ts, made below once the engines it asks exist).
  let drainFact: DrainFact | null = null
  let logDrain: LogDrain | null = null
  const readText = (path: string): string | null => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  }
  const hostFacts = new HostFactsCollector({
    drain: () => drainFact,
    admission: () => admission.state(),
    roomFor: (envId) =>
      crossHostThreads.capOf(envId) - crossHostThreads.liveThreadsOf(envId),
    ...(options.personIdle ? { idleS: () => options.personIdle!.getSystemIdleTime() } : {}),
    // he is not at a computer he drives from another: the input the picture posts here is his, from there
    away: () => presence.snapshot().screen === 'locked' || presence.snapshot().power === 'asleep' || screenDriveRef?.driving() === true,
    has: () => {
      const granted = computer?.service.state().permissions
      return { display: !isHeadless(), computer: !!granted?.accessibility && !!granted.screenRecording }
    },
    docket: { version: build.version, sha: build.sha },
    ...(options.updater ? { updater: () => ({ update: options.updater!.fact(), whenIdle: updateIdleSetting() }) } : isWorker() ? { updater: () => ({ deploys: hostJobs.deploy.installed() }) } : {}),
    sync: () => syncBookRef?.records() ?? [],
    checkouts: () => checkoutsRef?.snapshot() ?? null,
    apps: doctorVersions,
    slow: () => void checkoutsRef?.round(),
    // What the pressure table reads beside CPU and memory (shared/hostPressure.ts).
    load1: () => (build.platform === 'win32' ? null : (loadavg()[0] ?? null)),
    lagMs: sustainedLagMs,
    swap: () => (build.platform === 'linux' ? swapBytes({ readFile: readText }) : null),
    disk: () => diskOf(options.dataDir ?? dirname(dbPath)),
    override: pressureSeam(process.env.TEMP_CODE_TEST_PRESSURE_FILE, readText)
  })
  onAppVersions(() => hostFacts.appsMoved())
  const relayServer = new RelayServer({
    environmentId,
    attach: (ws, principal) => attach(ws as unknown as WebSocket, principal, 'remote'),
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? (method, params, opts) => link.request(method, params, opts) : null
    },
    rawFrames: (id) => !!peers.get(id)?.features?.includes('relay.rawFrames'),
    environments: () => listEnvironments(store).map((e) => ({ id: e.id, name: e.name })),
    presence,
    facade: () => ({ registry, origin: null, environmentId }),
    deliversNotices: () => apns !== null || hub !== null,
    browserEndpoints: localBrowserEndpoints,
    exchangeBrowserEndpoints: (id, endpoints) => exchangeBrowserEndpoints('outbound', id, endpoints),
    onBrowserEndpoints: (id, endpoints) => peerBrowserEndpoints.receive('outbound', id, endpoints),
    build,
    // What this host takes, published with its presence: a carrier says them in a relayed lane's hello.
    features: HOST_FEATURES,
    facts: hostFacts
  })
  // Away from computer (away.ts): the person's state, mirrored with the peers
  // (remote/awaySync.ts); while on, threads decide without asking.
  const away = new AwayService({
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    environmentId
  })
  // Whether the box marks this computer managed (devices/managedFence.ts): its fence, here.
  let rulesSyncRef: RulesSync | null = null
  const managedHere = new ManagedHere({
    environmentId,
    store,
    purge: () =>
      purgeManagedCopies({
        skills: skillStore,
        addons: addonStore,
        clearRules: () => rulesSyncRef?.clearHere([null, ...registry.listWorkspaces().map((w) => w.id)])
      })
  })
  const fenced = (): boolean => managedHere.current() !== null
  givenHost.managed = fenced
  /** Look at a master's run plan again, or at every one with threads on other computers (set where the plans are made). */
  let runPlansMoved: ((masterId?: string) => void) | null = null
  const peers = new Peers(
    { store, environmentId },
    {
      onOpen: (id, workspaces) => void linkStart.opened(id, workspaces),
      onClose: (id, code) => {
        linkStart.closed(id)
        linkRefusals.clear(id)
        relayServer.linkDown(id)
        macBridge.linkDown(id)
        macPorts.linkDown(id)
        if (given?.isBox(id)) portSource?.linkDown()
        keepAwake.peerDown(id)
        mastersWatchRef?.hostsMoved()
        // A batch with a thread on that host has no time for it now, and none for what rests on it.
        etasNow()?.waitsChanged()
        runPlansMoved?.()
        given?.onClose(id, code)
        accounts.nudge()
      },
      onRefused: (id) => given?.onRefused(id),
      onHello: (from, hello) => {
        managedHere.heard(hello.hosts)
        layoutPresence(from, hello.hosts)
      },
      onPush: (from, push) => {
        // The menu bar's masters (mastersWatch.ts) fold what the link already carries; nothing is consumed.
        mastersWatchRef?.onPeerPush(from, push)
        relayRosterRef?.onPush(from, push)
        if (given?.onPeerPush(from, push)) return
        if (push.push === 'work.rules') registry.jobGuidance?.changed(from)
        // A full key's computer is offered a device key in its place (devices/rekeyHere.ts).
        if (rekeyHereRef?.onPeerPush(from, push)) return
        // The giver hears its computers' news from the box: a setup link's claim, an ack (the first manifest after Allow).
        if (push.push === 'device-joined' && push.pairingId) return void setupLinksRef?.onJoined(push.pairingId).catch((err) => console.log(`[devices] setup claim not checked (${(err as Error).message})`))
        if (push.push === 'device-acked') void giverDevicesRef?.acked(push.envId)
        if (push.push === 'device-kind') void giverDevicesRef?.heardKind(push.envId, push.kind, push.managed)
        // A computer's setup checklist moved on the box: the giver's windows read it again.
        if (push.push === 'device-setup-run') return void toSetupWindowsRef?.(push)
        // One of his own computers offered a sign-in: the Computers group reads it.
        if (push.push === 'device-offer') return void giverOffersRef?.(push.envId)
        if (push.push === 'device-rekey') void giverRekeysRef?.heard(push.swap).catch((err) => console.log(`[rekey] the swap's news not kept (${(err as Error).message})`))
        // The host it registers with saw another machine take this computer's id (remote/peerIdentity.ts).
        if (push.push === PEER_IDENTITY_PUSH) return identityNotice.told(from, push.shared)
        managedHere.onPeerPush(push)
        if (push.push === 'presence') layoutPresence(from, push.hosts)
        // A managed computer answers what its fence refuses before any handler runs it.
        if (push.push === 'peer.call') {
          const refused = managedHere.callRefusal(push.method, push.params)
          const link = refused ? peers.get(from) : null
          if (refused) {
            console.log(`[managed] refused ${push.method} from ${from}`)
            if (link) void replyOverLink((method, params) => link.request(method, params), push.callId, { ok: false, error: refused }).catch(() => {})
            return
          }
        }
        if (push.push === 'peer.call' && push.method === 'work.standIn.read') {
          const link = peers.get(from)
          if (link) void import('./work/home/standIn').then(({ standIns }) => {
            if (!work) throw new Error('Work is unavailable.')
            return standIns(work.ctx).readHere(from, push.params?.args)
          }).then(result => replyOverLink((method, params) => link.request(method, params), push.callId, { ok: true, result }),
            () => replyOverLink((method, params) => link.request(method, params), push.callId, { ok: false, error: 'Cannot check that job.' })).catch(() => {})
          return
        }
        if (push.push === 'peer.call' && push.method === 'work.home.holds') {
          const link = peers.get(from)
          const args = push.params?.args
          const held = args && typeof args === 'object' && 'sector' in args && typeof args.sector === 'string' ? work?.holdsJob?.(from, args.sector) : undefined
          if (link) void replyOverLink((method, params) => link.request(method, params), push.callId,
            held === undefined ? { ok: false, error: 'Cannot check that job.' } : { ok: true, result: held }).catch(() => {})
          return
        }
        projectLinker.onPeerPush(from, push)
        projectSettings.onPeerPush(from, push)
        rulesSync.onPeerPush(from, push)
        storeSync.onPeerPush(from, push)
        if (awaySync.onPeerPush(from, push)) return
        if (appearanceSync.onPeerPush(from, push)) return
        if (layoutSync.onPeerPush(from, push)) return
        if (askSync.onPeerPush(from, push)) return
        if (syncPolicyHere.onPeerPush(from, push)) return
        if (convergeRef?.onPeerPush(push)) return
        // A linked host's dev servers, forwarded here (remote/macPorts.ts).
        if (push.push === 'ports') return void macPorts.onPorts(from, push.ports)
        // A window opened one of this computer's own dev servers through the box (remote/portSource.ts, lane N4).
        if (push.push === 'ports.relay') return void portSource?.onRelay(push.streamId, push.forwardId)
        if (push.push === 'ports.data') return void (portSource?.onData(push.streamId, push.seq, push.data) || macPorts.onData(from, push.streamId, push.seq, push.data))
        if (push.push === 'ports.close') return void (portSource?.onClose(push.streamId, push.seq, push.error) || macPorts.onClose(from, push.streamId, push.seq, push.error))
        if (relayServer.onPeerPush(from, push)) return
        if (hostDevices.onPeerPush(from, push)) return
        if (crossHostThreads.onPeerPush(from, push)) return
        if (crossHostAgents.onPeerPush(from, push)) return
        if (macPublish.onPeerPush(from, push)) return
        // The box moving a thread to or from this computer on another's ask (remote/sessionMover.ts, lane N5).
        if (onMovePeerPush(push, from, { mover: sessionMover, carrier: (id) => !!peers.get(id)?.features?.includes(MOVE_FEATURE), link: peerRequest })) return
        if (addonSignInMac.onPeerPush(from, push)) return
        if (browserCalls.onPeerPush(from, push, peerRequest(from))) return
        if (videoPublisher.onPeerPush(from, push)) return
        // Home asking this computer's own Servers service (servers/host.ts `serveFar`).
        if (push.push === 'peer.call' && push.method === SERVERS_FAR) {
          const link = peerRequest(from)
          if (link) void servePeerCall(push, from, (_method, params) => serversHost.serveFar(from, params), link, (line) => console.log(`[servers] ${line}`))
          return
        }
        if (memorySync.onPeerPush(from, push)) return
        if (harnessSync.onPeerPush(from, push)) return
        if (syncBookRef?.onPeerPush(from, push)) return
        if (releaseAnnouncer.onPeerPush(from, push)) return
        if (codeUpdates.onPeerPush(from, push)) return
        if (keepAwake.onPeerPush(from, push)) return
        if (peerDeploy.onPeerPush(from, push)) return
        if (!macBridge.onPeerPush(from, push)) accountSync.onPeerPush(from, push)
      }
    }
  )
  // A link's first steps refused, on either end, said once per link in the console and the stall log (remote/linkRefusals.ts).
  const linkRefusals = new LinkRefusals((line) => {
    console.log(`[link] refused: ${line}`)
    recordLinkRefusal(line)
  })
  const keyWords = (principal: Principal & { kind: 'remote' }): string => `key=${principal.keyId} name=${JSON.stringify(principal.name)}`
  // A link coming up registers this computer on it (the Mac bridge's peer.register), and only a registration the host
  // took starts the rest (remote/linkStart.ts): a host that refused this computer would refuse each leg, and one not
  // taken is asked again while the link stays open.
  // A box thread's page on this computer (remote/browserCall.ts): the box asks as one of his own computers, under the
  // Mac bridge's switch for it; a call it carried from another of his computers, under his switch for that one.
  const browserCalls = new BrowserCallServer({
    host: () => browserHooks.current,
    self: () => hereTarget() as ComputerKind,
    callerOf: (id) => (bridgeReach.carrier() === id ? BOX_ACTS_AS : null),
    // the box drives pages here only while the Mac bridge lets it run things and his computer-use switch for it is on
    // (stored on at his first link, remote/linkDefaults.ts): a page here is this computer's network and sign-ins, as its screen is
    turnedOn: (id) => (bridgeReach.carrier() === id ? !['off', 'read'].includes(macBridge.policyOf(id)) && macBridge.computerOf(id) : fenceOpen.of(id)),
    carrier: (id) => bridgeReach.carrier() === id
  })
  // Pages began to open here (a One Docket pane bound): the box hears the offer at once.
  browserHooks.opened = () => macBridge.offersChanged()
  const linkStart = new LinkStart<WorkspaceSnapshot>({
    register: async (id) => {
      const registered = await macBridge.linkUp(id)
      // A given computer's link to its box proved the device key in that peer.register, since the box refuses every
      // other call until then; then it reads its mail (devices/given.ts).
      if (given?.isBox(id)) await given.linkUp(id).catch((err) => console.log(`[devices] mail not read (${(err as Error).message})`))
      // One of his own computers tells the box its dev servers once registered there (remote/portSource.ts).
      if (given?.isBox(id)) portSource?.linkUp()
      // This computer's sync options before any leg's first round (remote/syncPolicy.ts); a host with none answers nothing.
      if (registered) await syncPolicyHere.refresh(id)
      // Its want, if the box keeps one for it (fleet/converge.ts).
      if (registered) void convergeRef?.kick()
      return registered
    },
    start: linkOpened,
    unregistered: () => {
      registry.recheckWaiting()
      etasNow()?.waitsChanged()
      accounts.nudge()
    },
    linked: (id) => peers.get(id)?.state().connected === true,
    log: (line) => console.log(`[peers] ${line}`)
  })
  let wipLinked: (() => void) | null = null
  // Everything a link starts once the host took this computer's registration.
  function linkOpened(id: string, workspaces: WorkspaceSnapshot): void {
    linkRefusals.clear(id)
    // The Mac claims the giver before its first sync after the upgrade, so its pushes are the giver's (devices/giver.ts).
    void claimGiverOn(id).finally(() => {
      void accountSync.syncWith(id)
      void layoutSync.linkUp(id)
      void askSync.linkUp(id)
    })
    void accountSync.pushHeadroom(id)
    void harnessSync.syncWith(id, 'link-up')
    void memorySync.syncWith(id, 'link-up')
    projectLinker.linkUp(id, workspaces)
    projectSettings.linkUp(id, workspaces)
    rulesSync.linkUp(id, workspaces)
    storeSync.linkUp(id, workspaces)
    runSkillImport()
    void awaySync.linkUp(id)
    void appearanceSync.linkUp(id)
    // A far master's host back in reach answers the questions it could not while away (sessions.ts recheckWaiting).
    registry.recheckWaiting()
    etasNow()?.waitsChanged()
    void sessionMover.settleWith(id)
    relayServer.linkUp(id)
    peerDeploy.linkUp(id)
    codeUpdates.linkUp(id)
    mastersWatchRef?.linkUp(id)
    // A settle that host sent while the link was down is lost: its batches here read it again (batch.ts linkUp).
    batchRunsRef?.linkUp(id)
    // Owed drops go, and a thread started again elsewhere meanwhile stops (startAgain.ts). The box takes neither before
    // the registration.
    wipLinked?.()
    // What a thread here owes that host (a settle, a give-up it was away for) goes now (crossHostThreads.ts linkUp).
    crossHostThreadsRef?.linkUp(id)
    accounts.nudge()
  }
  // The menu bar's masters (mastersWatch.ts), built once the batch engine is up; the links' pushes reach it through this.
  let mastersWatchRef: MastersWatch | null = null
  let relayRosterRef: RelayRoster | null = null
  // The batch engine (below), built after the links: a link coming up reaches it through this.
  let batchRunsRef: Batches | null = null
  // The far threads' service (below), built after the links: a link coming up reaches it through this.
  let crossHostThreadsRef: CrossHostThreads | null = null
  // Add-on grants (addons/addonGrants.ts) are built with the add-on host below; the sync reaches them through this.
  let addonGrantsRef: AddonGrants | null = null
  // The box's mailbox for given computers (devices/mailbox.ts), built with the giver below; the sync filters by it.
  let deviceMailboxRef: DeviceMailbox | null = null
  // The giver's windows hear an offered sign-in (devices/giverOffers.ts) through this, once the listeners exist below.
  let giverOffersRef: ((envId: string) => void) | null = null
  // Each registered computer's kind (computerKind.ts), set once the device bindings exist below.
  let kindOfRef: ((envId: string) => HostKind | null) | null = null
  let farAsksRef: FarAskBook | null = null
  let farWhoRef: ((principal: Principal) => FarWho) | null = null
  // A move request's asker as this host vouches for it (set below, beside sync.now's caller).
  let moveAsk: (req: ClientRequest, principal: Principal, connection: number) => MoveAsker | undefined = () => undefined
  let syncBookRef: SyncBook | null = null
  let syncPolicyBookRef: SyncPolicyBook | null = null
  let fleetWantsRef: FleetWantsBook | null = null
  let convergeRef: Converge | null = null
  // The computers up as the box last told the wants: a change may let Docket go on the next in the order.
  let fleetOnline = ''
  const fleetOnlineMoved = (): void => {
    if (!fleetWantsRef) return
    const up = hostRelay.hosts().filter((h) => h.link === 'up').map((h) => h.environmentId).sort().join()
    if (up === fleetOnline) return
    fleetOnline = up
    fleetWantsRef.presenceMoved()
  }
  let policyCallerRef: ((principal: Principal, connection: number) => Caller) | null = null
  let policyHomeRef: (() => { request<T>(method: string, params?: unknown): Promise<T> } | null) | null = null
  let syncCallerEnvRef: ((principal: Principal, connection: number) => string | null) | null = null
  let readinessRef: ReadinessReader | null = null
  let toSetupWindowsRef: ((push: SetupPush) => void) | null = null
  // Code-only updates (codeUpdates.ts), built after the sync book: its leg reaches them through this.
  let codeUpdatesRef: CodeUpdates | null = null
  let checkoutsRef: Checkouts | null = null
  const accountSync: AccountSync = new AccountSync({
    // A Mac one release behind names no handoff id; the box takes that only until a giver claims (devices/giver.ts).
    handoffIdRequired: () => !givers.legacy(),
    omitHandoffIds: !!process.env.TEMP_CODE_USER_DATA && process.env.TEMP_CODE_E2E_OLD_WIRE === '1',
    // The giver tells its computers; one of his own offers the giver a sign-in made here (devices/given.ts offerOwn).
    onVaultChanged: () => {
      giverDevices.manifestAllSoon()
      given?.offerSoon()
    },
    environmentId,
    store,
    peers,
    nudge: () => accounts.nudge(),
    refreshNow: async () => {
      // Routed now from the vault, never behind a usage ask in flight; the gateway child's copy before the answer.
      await accounts.routeNow()
      await runningGateway()?.flushAccountsChanged()
    },
    refreshUsage: (provider) => accounts.refresh(provider),
    headroom,
    addonHome: (id) => addonGrantsRef?.homeOf(id) ?? null,
    addonKnown: (id) => addonStore.get(id) !== null,
    // A grant is pulled or broadcast only where its row's scope is shared: a global row's with every host, a
    // workspace's only while the workspace is linked to the other hosts' copies (a Work workspace never is,
    // shared/projectLinks.ts). A workspace only this host has keeps its keys here.
    addonShared: (id) => {
      const row = addonStore.get(id)
      if (!row) return false
      if (row.workspaceId === null) return true
      const ws = registry.listWorkspaces().find((w) => w.id === row.workspaceId)
      return !!ws?.linkId && pairable(ws)
    },
    onRemoved: (service, name) => {
      if (service === ADDON_SERVICE) addonGrantsRef?.onRemoved(name)
    },
    onClaimed: (service, name) => {
      if (service === ADDON_SERVICE) addonGrantsRef?.onClaimed(name)
    },
    // A given computer's pull, rotations and removals carry only what its newest verified manifest admits.
    admittedFor: (envId) => (managedBound(envId) ? null : deviceMailboxRef?.admittedFor(envId)),
    // On a given computer: only what its newest manifest admits lands, and a given row is never pushed, handed off or made live.
    admitted: () => given?.admitted(),
    givenRow: (service, name) => given?.isGivenRow(service, name) ?? false
  })
  usageSamples.current = (service, account, window) => {
    accounts.observeFreshWindow(service, account, window, { resetUnread: resetUnread() })
    accountSync.pushHeadroomSoon()
  }
  usageAnswers.current = (service, account, labels) => {
    accounts.observeFreshAnswer(service, account, labels)
    accountSync.pushHeadroomSoon()
  }
  accountSyncHooks.current = accountSync
  // This computer's sync options as the box last said them (remote/syncPolicy.ts): each leg below honours its kind's.
  const syncPolicyHere = new SyncPolicyHere({
    environmentId,
    store,
    defaultKind: () => (actsAsGiven() ? 'managed' : 'giver'),
    link: (id) => (peers.get(id)?.connected ? peers.get(id)! : null),
    moved: () => {
      hostFacts.syncMoved()
      appearanceSync.policyMoved()
      layoutSync.policyMoved()
      askSync.policyMoved()
      layoutBook.announce()
      for (const link of peers.all()) if (link.connected) { void layoutSync.linkUp(link.id); void askSync.linkUp(link.id) }
    }
  })
  const policyOf = (kind: SyncPolicyKind) => () => syncPolicyHere.value(kind)
  // The user's Claude Code and Codex config, mirrored onto the same hosts
  // (remote/harnessSync.ts). A headless host (the box) receives and does not send; a PC sends only as one of his own.
  // A home per computer (remote/peerHomes.ts): heard at registration, in memory exchanges and in harness manifests.
  const peerHomes = new PeerHomes(store)
  const harnessSync = new HarnessSync({
    environmentId,
    fenced,
    store,
    peers,
    policy: policyOf('harness'),
    dataDir: options.dataDir ?? dirname(dbPath),
    // The giver and his own computers send and take; the box relays; a given or managed one does neither (decision 12).
    defaultEnabled: () => harnessSyncDefault(isHomeBox(), process.platform, storedKind(store)),
    kind: () => storedKind(store),
    // On the giver, files another computer wrote wait for his press (Settings → Sync).
    holds: (id) => givesOn(id),
    homes: peerHomes,
    // On the box: a PC's manifest and pulls are taken only from one of his own (peerHomes.ts pcSyncRefusal).
    peerKind: (id) => kindOfRef?.(id) ?? null,
    nameOf: (id) => hostNameOf(id),
    // A change landed here reaches every other computer registered here that sends harness config.
    nudgePeers: (frame, except) => {
      for (const id of peerCalls.registeredIds()) if (id !== except && takesMemoryNudge(kindOfRef?.(id) ?? null)) peerCalls.push(id, frame)
    },
    workRoot: () => workRoot(store).root
  })
  harnessSync.start()
  // Deploy and publish from the app (hostJobs.ts): the box's trigger
  // directory and the Mac's release scripts, each a log sockets may tail.
  // A release is built in a clean tree of its commit, made for the run and removed after it, one at a time on this
  // host (releaseTree.ts): the Mac's publish and, on the box, a release's Windows files.
  // Its git is the Publisher's: the one the login shell finds, since the app's own PATH may hold none.
  const releaseTrees = new ReleaseTrees({ root: join(treesRootOf(options.dataDir ?? dirname(dbPath)), 'publish'), git: (args, cwd) => hostJobs.publish.git(args, cwd) })
  const hostJobs: HostJobs = { deploy: new DeployTrigger({ version: build.version, heard: (lines) => logDrain?.heard(lines), ended: () => logDrain?.ended() }), publish: new Publisher({ store, selfUpdate: options.selfUpdate, trees: releaseTrees, installedApp: () => installedAppOf() }) }
  // The computer proofs a publish left due, run on the installed app's Mac while he is away (nightProofs.ts).
  const personIdle = options.personIdle
  const nightProofs =
    isMacHost() && !isHeadless() && options.prodData && personIdle
      ? new NightProofs({
          checkout: () => hostJobs.publish.checkout(),
          git: (args, cwd) => hostJobs.publish.git(args, cwd),
          // every code workspace away: the proofs take this Mac's screen, whichever repo he left running
          away: () => away.every('code'),
          presence: () => presence.snapshot(),
          idleS: () => personIdle.getSystemIdleTime(),
          busy: () => (hostJobs.publish.log.status.phase === 'running' ? 'a publish is running' : null),
          watchTouch: startTouchWatch,
          trees: releaseTrees,
          startGate: (cwd, args, gateDir) => startNightGate(loginShell(), { ...scriptsEnv(), TEMP_CODE_GATE_DIR: gateDir }, cwd, args),
          tell: (words) => options.tell?.(words),
          log: (line) => console.log(line)
        })
      : null
  nightProofs?.start()
  // The harnesses' own notes (Claude Code's per-project memory and plans,
  // Codex's memories; remote/memorySync.ts) cross both ways: this host
  // drives over the links it holds, and nudges the hosts linked to it.
  const memorySync = new MemorySync({
    environmentId,
    fenced,
    store,
    homes: peerHomes,
    peers,
    policy: policyOf('memory'),
    dataDir: options.dataDir ?? dirname(dbPath),
    pathMap: () => harnessSync.pathMap(),
    workRoot: () => workRoot(store).root,
    hostName: () => hostLabel(),
    // Each repo has one journal: the copies of a linked project trade the lines the other lacks (remote/journalSync.ts).
    journals: () => {
      const code = new Set(registry.listWorkspaces().filter((w) => w.kind !== 'work').map((w) => w.id))
      return registry.listProjects().flatMap((p) => (p.linkId && !p.archived && code.has(p.workspaceId) ? [{ linkId: p.linkId, cwd: p.cwd }] : []))
    },
    // A PC syncs memory only as one of his own; the box takes a PC's exchange only from one (G3).
    kind: () => storedKind(store),
    peerKind: (id) => kindOfRef?.(id) ?? null,
    walkReuseMs: MEMORY_WALK_REUSE_MS,
    // A settle here goes to every host registered here that syncs memory, a landing from one to the others; in turn.
    nudgePeers: (frame, except) => nudgeInTurn(peerCalls.registeredIds(), (id) => kindOfRef?.(id) ?? null, (id) => void peerCalls.push(id, frame), except)
  })
  memorySync.start()
  // One project across hosts (remote/projectLinks.ts): over the links this
  // host holds, pair its workspaces and projects with the peer's and stamp
  // the link ids both copies share, then make the copies still missing on
  // either side (`linkedCopies` below is this host's project.ensureLinked).
  const projectLinker = new ProjectLinker({
    environmentId,
    platform: build.platform,
    headless: build.headless,
    registry,
    peers,
    ensureLinked: (args) => ensureLinked(linkedCopies, args),
    workRoot: () => workRoot(store).root,
    store
  })
  projectLinker.start()
  // A linked project's settings live on its home, the box
  // (remote/projectSettingsSync.ts): this host follows the home's copy and
  // sends every settings write of such a project there.
  const projectSettings = new ProjectSettingsSync({ environmentId, platform: build.platform, headless: build.headless, registry, store, peers, fenced, policy: policyOf('shared') })
  projectSettings.start()
  // Rules, thread defaults, global Plans and Reviews: one copy, on the same home
  // (remote/rulesSync.ts); and what each linked host runs, which a spawn
  // there is checked against (peerCatalogs.ts).
  bootMark('services-a')
  const peerCatalogs = new PeerCatalogs(store)
  setPeerCatalogs(peerCatalogs)
  const rulesSync = new RulesSync({
    environmentId,
    platform: build.platform,
    headless: build.headless,
    registry,
    store,
    peers,
    catalog: visibleCatalog,
    peerCatalogs,
    fenced,
    policy: policyOf('shared')
  })
  rulesSyncRef = rulesSync
  rulesSync.start()
  // Add-ons and skills: one copy on the same home, both tables followed together (remote/storeSync.ts).
  const storeSync = new StoreSync({ environmentId, home: rulesSync, addons: addonStore, skills: skillStore, store, peers, fenced, policy: policyOf('shared') })
  storeSync.start()
  const stores = storeRpc({ addons: addonStore, skills: skillStore, sync: storeSync, onAddonRemoved: (id) => addonGrantsRef?.onAddonRemoved(id) })
  // A job and its repos share a shelf (work/shelf.ts): each one's threads have the skills and read the memory of both.
  const jobShelf = new JobShelf({
    facts: () => ({ ...scopeFactsOf(registry), links: () => allLinks(db), host: environmentId }),
    enabled: () => workEnabled(store),
    store,
    workspaceOf: (s) => workspaceOfThread(s, registry.listWorkspaces(), registry.listProjects()),
    projects: () => registry.listProjects(),
    memoryRoot: () => join(personClaudeDir(), 'projects'),
    homeFolder: (standIn) => {
      const job = rulesSync.homeJob(standIn)
      return job ? memorySync.folderHere(standIn.home!, job.path) : null
    }
  })
  configureJobShelf(jobShelf)
  // The skills each CLI gets, written out under <userData>/harness on every
  // host (skills/materialize.ts), their path text localized through memory
  // sync's map of the peer's home; the drivers point a CLI at the generation.
  const skillMaterializer = new SkillMaterializer({
    root: join(options.dataDir ?? dirname(dbPath), 'harness'),
    skills: skillStore,
    workspaces: () => registry.listWorkspaces(),
    platform: hostPlatform(),
    home: homedir(),
    textMap: () =>
      skillTextMap({ platform: hostPlatform(), base: harnessSync.pathMap(), peers: memorySync.peerHomes(), translate: (h, w) => memorySync.translationFor(h, w) }),
    onTextMap: (fn) => memorySync.onPeerHome(fn),
    joinedTo: jobShelf.joinedIds,
    onJoined: (fn) => jobShelf.onChange(fn),
    // Claude and Muse reach a generation through the scope pointers, which gc spares; a live codex app-server holds one by path.
    inUse: () => codexLiveRoots()
  })
  skillMaterializer.start()
  configureMaterializedSkills(skillMaterializer)
  // One stable path per (provider, scope) the drivers point a CLI at (skills/pointers.ts),
  // moved to the scope's current generation after every write-out.
  const skillScopePointers = new SkillPointers({
    root: join(options.dataDir ?? dirname(dbPath), 'harness'),
    materializer: skillMaterializer,
    workspaces: () => registry.listWorkspaces(),
    onWorkspaces: (fn) => registry.onCatalog((kind) => kind === 'workspaces' && fn())
  })
  skillScopePointers.start()
  configureSkillPointers(skillScopePointers)
  // Every CLI reads the store's skills for its thread's scope, and only those
  // (skills/claudeRoots.ts, codexSkills.ts, museConfigDirs.ts): the scope is
  // the thread's own workspace, the rule the skill tools use for their caller.
  const skillScopeOf = jobShelf.scopeOf
  configureClaudeSkillRoots({ scopeOf: skillScopeOf, pointers: skillScopePointers, root: join(options.dataDir ?? dirname(dbPath), 'harness') })
  configureCodexSkills({ scopeOf: skillScopeOf, pointers: skillScopePointers })
  configureMuseSkills({ scopeOf: skillScopeOf, pointers: skillScopePointers })
  // agy reads one skills folder per account's profile, so the global view: `<profile>/config/skills` (antigravityProfiles.ts);
  // a Work thread's own config dir links its workspace's (antigravityWork.ts).
  configureAntigravitySkills(skillScopePointers.path('antigravity', null), (session) => skillScopePointers.path('antigravity', skillScopeOf(session)))
  // His own MCP servers (userServers.ts): which of them a thread of each workspace starts on this computer. A bare command
  // is looked up on the PATH every agent app gets; each look keeps that PATH for the next, so none waits on a login shell.
  let agentEnv: NodeJS.ProcessEnv | null = null
  const onAgentPath = (command: string): boolean => {
    void harnessEnv().then((env) => void (agentEnv = env), () => {})
    return !agentEnv || (process.platform === 'win32' ? whichWin(command, agentEnv) : programAt(command, { env: agentEnv })) !== null
  }
  const userServers = new UserServerRules({
    claudeJson: personClaudeJson,
    codexToml: () => join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'),
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    headless: !!build.headless || isWorker(),
    onPath: onAgentPath,
    workspaces: () => registry.listWorkspaces().filter((w) => w.kind !== 'work').map((w) => ({ id: w.id, name: w.name })),
    workspaceOf: (s) => workspaceOfThread(s, registry.listWorkspaces(), registry.listProjects())
  })
  configureUserServers(userServers)
  configureRefusedSignIns(store)
  // The slash menu lists what the CLIs run: the store's skills, never the home folders'.
  configureCommandSkills({
    storeDir: (provider, cwd) =>
      join(skillMaterializer.dirFor(provider, provider === 'antigravity' ? null : workspaceForCwd(registry.listWorkspaces(), registry.listProjects(), cwd)), 'skills'),
    readHome: false
  })
  /** A store write as a thread or the import makes it: storeRpc as this host's own caller, a refusal answered as its words. */
  const storeWrite = (input: SkillInput, expectUpdatedAt: number): Promise<{ skill: SkillMeta } | string> =>
    stores.handle({ method: 'skills.set', params: { skill: input, expectUpdatedAt } }, LOCAL_PRINCIPAL).then(
      (r) => r as { skill: SkillMeta },
      (err: unknown) => (err instanceof Error ? err.message : String(err))
    )
  const skillToolDeps: SkillToolDeps = {
    environmentId,
    rootOf: (s) => registry.get(registry.rootSessionOf(s.id)) ?? s,
    workspaceOf: (s) => {
      const ws = jobShelf.reachOf(s)[0]
      return ws ? { id: ws.id, name: ws.name } : null
    },
    joinedTo: (s) => jobShelf.reachOf(s).slice(1).map((w) => ({ id: w.id, name: w.name })),
    requestApproval: (sessionId, req) => registry.requestApproval(sessionId, req),
    // A thread of a job writes and removes skills for its job and that job's repos only, whichever harness asks (apptools.ts).
    scopeRefusal: (caller, workspaceId) => workSkillRefusal(caller, workspaceId, jobShelf.reachOf(caller).map((w) => w.id)),
    skills: skillStore,
    write: storeWrite,
    remove: (id, expectUpdatedAt) =>
      stores.handle({ method: 'skills.remove', params: { id, expectUpdatedAt } }, LOCAL_PRINCIPAL).then(
        (r) => r as { removed: boolean },
        (err: unknown) => (err instanceof Error ? err.message : String(err))
      ),
    settle: () => skillMaterializer.whenSettled()
  }
  setAppSkillTools(skillToolDeps)
  // The one-time import of the person's skills (skills/import.ts): the Mac
  // only, at boot and at each link-up until it has run once whole.
  let skillImport: Promise<unknown> | null = null
  const runSkillImport = (): void => {
    if (skillImport || store.getSetting(SKILL_IMPORT_KEY) !== null) return
    skillImport = importSkills({
      platform: hostPlatform(),
      home: homedir(),
      store,
      existing: () => skillStore.list(),
      storeHome: () => {
        const home = rulesSync.homeOf()
        return home === environmentId ? null : { id: home, online: peers.get(home)?.connected ?? false }
      },
      follow: (id) => storeSync.syncWith(id),
      write: storeWrite
    })
      .catch((err: unknown) => console.log(`[skills] import failed: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => {
        skillImport = null
      })
  }
  runSkillImport()
  // Add-on grants (addons/addonGrants.ts): the vault-backed source, the keeper, one host for each
  // write, the sweep, and the sign-in on a host with a browser. TEMP_CODE_OAUTH_BROWSER=follow, on an
  // isolated instance, signs in with no browser: the authorize redirect is followed to the callback.
  const grantFetch = options.addonFetch ?? ((input: string, init?: RequestInit) => fetch(input, init))
  const browserSeam = !!process.env.TEMP_CODE_USER_DATA && process.env.TEMP_CODE_OAUTH_BROWSER === 'follow'
  const openSignIn = browserSeam ? followSignIn : options.openExternal
  const addonGrants: AddonGrants = new AddonGrants({
    environmentId,
    addons: addonStore,
    accountSync,
    scopeHome: (workspaceId) => (storeSync.homeFor(workspaceId) ? rulesSync.homeOf() : null),
    peers,
    hostName: (id) => hostNameOf(id) ?? id,
    grantsChanged: (addonId) => addonHost.grantsChanged(addonId),
    signIn:
      (!isHeadless() || browserSeam) && openSignIn
        ? oauthFlow({ fetch: grantFetch, open: openSignIn, trace: process.env.TEMP_CODE_ADDON_TRACE === '1' ? (line) => console.log(line) : undefined })
        : null,
    probe: (spec, fields) => probeFields(spec, fields, grantFetch),
    resync: (home) => accountSync.resyncWith(home),
    // A dev or proof instance on the installed app's vault never removes a grant from it (addonGrants.ts `borrowsVault`).
    borrowedVault: options.borrowedVault ?? false
  })
  addonGrantsRef = addonGrants
  addonGrantsHook.current = addonGrants
  const grantsRpc = grantRpc(addonGrants)
  // The add-on host (addons/addonHost.ts): every enabled add-on of this host's platform runs in a
  // utility process of its own, its grant read fresh on each ask (the vault through AddonGrants, or a test's file).
  const grantSeam = grantSourceFor(addonStore, () => addonHost.grantsChanged(null))
  const addonHost: AddonHost = new AddonHost({
    store: addonStore,
    spawnChild: options.spawnAddonHost,
    grants: grantSeam === vaultGrantSource ? addonGrants : grantSeam,
    platform: () => hostPlatform(),
    cwd: () => workRoot(store).root
  })
  addonGrantHook.current = (addonId) => addonHost.grantsChanged(addonId)
  // Away from computer: one state on every host, newest wins (remote/awaySync.ts).
  const awaySync = new AwaySync({ environmentId, away, peers, store })
  awaySync.start()
  // Themes and the composer's models: one record on every computer, newest wins (remote/appearanceSync.ts).
  const appearanceBook = new AppearanceBook(store)
  const appearanceSync = new AppearanceSync({ book: appearanceBook, peers, policy: policyOf('looks') })
  appearanceSync.start()
  const layoutBook = new WorkspaceLayoutBook(store, () => syncPolicyHere.value('looks') === 'follow')
  // A signed manifest can predate an offline demotion. Require the pinned
  // box to confirm ownership once per launch, then allow offline edits.
  let layoutRole: { box: string; kind: string; generation: number; at: number } | undefined
  function layoutAccess() {
    if (actsAsGiven() || fenced()) return 'denied'
    if (!givenHost.current()) return 'allowed'
    if (!layoutRole || !given?.isBox(layoutRole.box) || given.state()?.generation !== layoutRole.generation) return 'pending'
    return layoutRole.kind === 'own' ? 'allowed' : 'denied'
  }
  function updateLayoutAccess() {
    const access = layoutAccess()
    layoutBook.setAccess(access, access === 'allowed' && givenHost.current() ? layoutRole : undefined)
  }
  function layoutPresence(from: string, hosts?: readonly { environmentId: string; kind?: string }[]) {
    if (given?.isBox(from)) {
      const kind = hosts?.find(h => h.environmentId === environmentId)?.kind
      const generation = given.state()?.generation
      if (kind && generation !== undefined) layoutRole = { box: from, kind, generation, at: Date.now() }
    }
    updateLayoutAccess()
  }
  const layoutSync = new WorkspaceLayoutSync({
    book: layoutBook,
    peers,
    policy: () => layoutAccess() === 'allowed' ? syncPolicyHere.value('looks') : 'off',
    accepts: id => givenHost.current() ? !!given?.isBox(id) : givesOn(id) && !!peers.get(id)?.build?.headless
  })
  layoutSync.start()
  // What he asked for (askList.ts): events this host keeps, merged with his other computers' under the layout's own
  // fence (his computers alone) and the `shared` sync option.
  const askBook = new AskBook(db)
  const askSync = new AskListSync({
    book: askBook,
    peers,
    policy: () => layoutAccess() === 'allowed' ? syncPolicyHere.value('shared') : 'off',
    accepts: id => givenHost.current() ? !!given?.isBox(id) : givesOn(id) && !!peers.get(id)?.build?.headless
  })
  askSync.start()
  // Moving one thread between this host and a peer (remote/sessionMover.ts); its stop on a usage limit goes with it (limitMove.ts).
  registerMoveModule(db, limitMoveModule())
  // The first message's rules his Stop left owed go with it too; an older host refuses by name (firstRulesMove.ts).
  registerMoveModule(db, firstRulesMoveModule())
  // A thread the Fable fallback moved keeps the Fable it goes back to (fableReturn.ts); an older host refuses by name.
  registerMoveModule(db, tableMoveModule('fable-return', 'fable_falls'))
  // Only a bound owner route may carry a protected thread. The box checks
  // both registrations again when it carries a move between two peers.
  const projectMoves = (id: string): boolean => {
    if (fenced() || selfKind() === 'given' || !hostLinks.offers(id, PROJECT_MOVE_FEATURE)) return false
    if (hostLinks.via(id) === 'relay') {
      const box = hostLinks.relayBox()
      return !!box && hostLinks.offers(box, PROJECT_MOVE_FEATURE) && trustedPeer(box)
    }
    return trustedPeer(id)
  }
  const trustedPeer = (id: string) => trustedWorkStarter(id, peerCalls, kindOfRef?.(id) ?? null, key =>
    deviceBindings.byKey(key)?.envId === id && deviceBindings.ownKey(key),
    peers.get(id), () => givenHost.current() ? !!given?.isBox(id) : givesOn(id) && !!peers.get(id)?.build?.headless)
  registry.projectMovePeer = id => ({ name: hostNameOf(id) ?? id, allowed: projectMoves(id), relay: hostLinks.via(id) === 'relay', code: codeMoves(id) })
  const codeMoves = (id: string): boolean => {
    const box = hostLinks.via(id) === 'relay' ? hostLinks.relayBox() : null
    return hostLinks.offers(id, JOB_CODE_MOVE_FEATURE) && (!box || hostLinks.offers(box, JOB_CODE_MOVE_FEATURE))
  }
  /** A thread's folders as a move reads them (moveFolder.ts). */
  const moveWork = (s: SessionMeta): MoveWork => ({
    cwd: s.cwd,
    projectCwd: (s.projectId ? registry.getProject(s.projectId)?.cwd : null) ?? null,
    resources: resources.list(s.id),
    self: environmentId,
    exists: existsSync
  })
  const sessionMover = new SessionMover({
    host: {
      db,
      environmentId,
      // The worktree the branch step makes for a landed thread is the thread's own from then on (threadResources.ts).
      recordResource: (sessionId, r) =>
        void resources.record(sessionId, environmentId, {
          created: [{ kind: 'worktree', identifier: r.path, label: r.branch ?? basename(r.path), branch: r.branch }],
          removed: []
        }),
      dataDir: options.dataDir ?? dirname(dbPath),
      home: () => homedir(),
      workRoot: () => workRoot(store).root,
      pathMap: () => harnessSync.pathMap(),
      claudeDir: claudeConfigDir,
      codexDir: codexHomeDir,
      forget: (ids) => store.forgetSessions(ids),
      projectMoves,
      peerName: id => hostNameOf(id) ?? id,
      plainFolder: (rootId) => registry.plainFolderOf(rootId),
      moveFolder: async (rootId, forLoad) => {
        const s = registry.get(rootId)
        if (!s) return null
        if (!forLoad) return askedFolder(moveWork(s))
        // Asked by the app, here or on the master's computer, which sees less of it than this one does.
        if (s.landing || engineReviewing(s.id) || (s.background?.agents.length ?? 0) > 0) throw new Error('the thread is landing, in review or waiting on a helper')
        const work = loadFolder(moveWork(s))
        if ('why' in work) throw new Error(`the thread stays: ${work.why}`)
        return work.folder
      },
      // Each computer's `checkouts` fact lists the projects it has a folder for, one that is no repo too.
      holdsProject: async (peer, links) => {
        const rows = (await crossHostAgents.fleet())?.hosts.find((h) => h.environmentId === peer)?.facts.checkouts?.rows
        return rows ? rows.some((r) => links.includes(r.project)) : null
      },
      projectSites: () => registry.projectSites,
      confirmCode: (job, workspaceLinkId) => crossHostThreads.confirmCode(job, workspaceLinkId),
      codeOnly: async (id) => (await registry.workMove?.codeOnly?.(id)) ?? false,
      mayClone: () => selfKind() !== 'given',
      projectLink: (projectId) => registry.projectLinkFacts(projectId),
      ensureLinked: (args) => ensureLinked(linkedCopies, args)
    },
    registry,
    peers,
    // Lane N5: a host reached either way (its link, or the socket it registered here), the box that carries moves
    // between computers, the box's record of each move it carried, and this host's own judgement of who asked.
    reach: (id): MoveLink | null => {
      const link = peers.get(id)
      if (link?.connected) return link
      if (!peerCalls.online(id, MOVE_FEATURE)) return null
      return {
        env: { name: peerCalls.nameOf(id) ?? id },
        request: <T,>(method: string, params?: unknown, opts?: { timeoutMs?: number }) =>
          peerCalls.call<T>(id, method as MacPeerMethod, params as Extract<MacBridgePush, { push: 'peer.call' }>['params'], opts?.timeoutMs ?? 120_000)
      }
    },
    hub: () => {
      // The home box carries moves itself (`hostHeadless`: a proof's Mac is none, though it has no window).
      if (hostHeadless()) return null
      const box = peers.all().find((l) => l.connected && l.features?.includes(MOVE_FEATURE))
      return box ?? null
    },
    store,
    terms: (asker) =>
      moveTermsHere({
        asker,
        self: isHomeBox() ? 'box' : givenHost.current() ? (givenHost.own() ? 'own' : 'given') : 'giver',
        turnedOn: !!asker.environmentId && fenceOpen.of(asker.environmentId)
      }),
    flush: () => {
      registry.flushFolds()
      store.flushEvents()
    }
  })
  sessionMover.thawStale()
  const peerCalls = new PeerCalls(environmentId)
  peerCalls.setIdentities(peerIdentities)
  // The calls that came as a computer on a link not registered as it (remote/peerBound.ts): refused while the box
  // enforces identities, else counted and logged for `identity.check`.
  const boundWatch = new BoundWatch(Date.now(), (line) => console.log(`[peers] ${line}`))
  // How another host's main process is reached, whichever way the socket runs
  // (remote/hostLinks.ts): a peer.call down a socket it registered here, or a
  // request on its listener over this host's own link to it.
  const peerRequest = (id: string): LinkRequest | null => {
    const link = peers.get(id)
    return link?.connected ? (method, params, opts) => link.request(method, params, opts) : null
  }
  const browserPeerLinks = (announcing = false) => {
    const { outbound, inbound } = browserPeerIds()
    const dialed = outbound.map((id) => ({ id, direction: 'outbound' as const, link: peerRequest(id) }))
    const registered = inbound.filter((id) =>
      !outbound.includes(id) || (announcing && !dialed.some((peer) => peer.id === id && peer.link))
    ).map((id) => {
      const connection = peerCalls.connectionOf(id)
      const link = connection !== null && browserPeerConnections.has(connection)
        ? (_method: string, params: unknown, options: { timeoutMs: number }) =>
            peerCalls.call(id, 'relay.browserEndpoints', params as { from: string; args: RelayBrowserEndpointsArgs }, options.timeoutMs)
        : null
      return { id, direction: 'inbound' as const, link }
    })
    return [...dialed, ...registered]
  }
  // The box's list of his computers, kept here so a thread can name one it has no link to (lane E4, `relay`).
  const relayRoster = new RelayRoster()
  relayRosterRef = relayRoster
  peers.onLinkUp((id) => void relayRoster.ask(id, peerRequest(id)))
  const hostLinks = new HostLinks({
    calls: peerCalls,
    offer: CROSS_HOST_OFFER,
    link: peerRequest,
    linkIds: () => listEnvironments(store).map((e) => e.id),
    features: (id) => peers.get(id)?.features ?? null,
    self: environmentId,
    listed: (box) => relayRoster.rows(box)
  })
  // Pages and media of a thread on a computer this one has no link to: over a lane through the box that lists it, as a
  // window's own (remote/farLanes.ts). A saved host has a link of its own, up or down, and is never relayed.
  const farLanes = new FarLanes(async (host) => {
    const listed = (id: string) => relayRoster.rows(id).find((r) => r.environmentId === host)
    const boxes = listEnvironments(store).map((e) => e.id)
    // A window painted at launch asks before the box's link is up, or before the box has said what it lists.
    if (!boxes.some((id) => listed(id) && peers.get(id)?.connected))
      await Promise.all(boxes.map(async (id) => {
        await peers.get(id)?.connect()
        await relayRoster.ask(id, peerRequest(id))
      }))
    const box = boxes.find((id) => listed(id))
    const link = box ? peers.get(box) : undefined
    if (!box || !link) throw new Error('the box does not list it')
    if (!link.connected || !link.route) throw new Error('the box is not connected')
    const row = listed(box)!
    if (row.link === 'down') throw new Error(`${row.name ?? 'it'} is offline`)
    return { url: link.route.url, ticket: () => given?.windowTicket(box) ?? link.request<{ ticket: string }>('remote.ticket', {}) }
  })
  /** A read of a page or a media file on another computer: its own link, else a lane through the box. */
  const readFrom = async <T>(host: string, method: 'page.read' | 'media.read', params: unknown, timeoutMs: number): Promise<T> => {
    const link = peers.get(host)
    if (!link) return farLanes.read<T>(host, method, params, timeoutMs)
    await link.connect()
    return link.request<T>(method, params, { timeoutMs })
  }
  // The box carries a call one of his computers makes to another (lane E4); a settle kept for one away goes as it registers.
  const threadForward = new ThreadForwardRelay({ environmentId, store, kindOf: (id) => kindOfRef?.(id) ?? null, links: hostLinks })
  peerCalls.onRegister((id) => void threadForward.registered(id))
  // The box carries a Mac bridge call one of his computers makes for another (lane N3, remote/bridgeForward.ts).
  const bridgeForward = new BridgeForwardRelay({ environmentId, kindOf: (id) => kindOfRef?.(id) ?? null, calls: peerCalls })
  // This computer's side of N3: the box that carries bridge calls, the computers it lists, and the way MacTools reaches
  // a bridge host, registered here or through the box. Only the giver and his own computers send or take one.
  const selfKind = (): 'giver' | 'own' | 'given' => (givenHost.current() ? (givenHost.own() ? 'own' : 'given') : 'giver')
  const bridgeBox = (): { id: string; request: LinkRequest } | null => {
    for (const e of listEnvironments(store)) {
      const request = peerRequest(e.id)
      if (request && peers.get(e.id)?.features?.includes(BRIDGE_FORWARD_FEATURE)) return { id: e.id, request }
    }
    return null
  }
  const bridgeReach = new BridgeReach({
    peer: peerCalls,
    self: environmentId,
    maySend: () => selfKind() !== 'given',
    box: bridgeBox,
    listed: (box) => relayRoster.rows(box)
  })
  // The hosts this one knows: the ones it saved (and dials), and the ones
  // that dialed it and registered (the Mac on the box), named by their key.
  const knownHosts = (): { id: string; name: string }[] => {
    const saved = listEnvironments(store).map((e) => ({ id: e.id, name: e.name }))
    const registered = peerCalls.registeredIds().filter((id) => !saved.some((e) => e.id === id)).map((id) => ({ id, name: shortHostName(peerCalls.info(id)?.name ?? peerCalls.nameOf(id) ?? id) }))
    return [...saved, ...registered]
  }
  const hostNameOf = (id: string): string | null => knownHosts().find((e) => e.id === id)?.name ?? relayRoster.nameOf(id)
  // Whether this Mac can sign is asked of its Keychain now and then: a changed answer registers again on every link,
  // so the box's choice of a Mac to publish on follows the Keychain (remote/macPublish.ts `SigningWatch`).
  const signingWatch = new SigningWatch({ changed: () => macBridge.offersChanged() })
  signingWatch.start()
  // The Mac bridge (docs/box.md): this host as the Mac, answering the hosts it
  // links to under its own policy; and as the box, asking a registered Mac.
  // Whether this computer and `envId` are both his own (docs/agents/several-computers.md "Threads from another computer"):
  // then its threads here count against this computer's running cap alone.
  const hisOwn = (envId: string): boolean =>
    ownCaller({ here: isWorker() ? 'own' : hereTarget(), kind: kindOfRef?.(envId) ?? null, registered: peerCalls.registrantOf(envId) !== undefined })
  const macBridge = new MacBridge({
    ownCaller: hisOwn,
    runningCap: () => admission.state().cap,
    environmentId,
    onLimits: (envId) => relayServer.limitsMoved(envId),
    store,
    // While the person is away for the calling thread's workspace (the key its box names), a call that would ask them here is decided at once.
    away: (caller) => away.forCaller(caller),
    managedRoots: () => managedRoots(),
    environments: () => listEnvironments(store).map((e) => ({ id: e.id, name: e.name })),
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? (method, params, opts) => link.request(method, params, opts) : null
    },
    offers: () => hostOffers({ addonSignIn: addonGrants.canSignIn, video: computer !== null, pages: !!browserHooks.current && browserHooks.current.refusal() === null }),
    // The thread cap counts the threads a host started here that are live (crossHostThreads below).
    liveThreads: (envId) => crossHostThreads.liveThreadsOf(envId),
    // The relay's host row on the carrier: this host's name, presence and build.
    registration: (envId) => ({
      ...relayServer.registration(envId),
      ...machineSaid(options.machine),
      hasReleaseCheckout: hasReleaseCheckout(hostJobs.publish.checkout()),
      // The watch's latest answer; before its first (seconds after the start) nothing is said, as an older Mac
      // says nothing, and that first answer registers again. The Keychain is never asked in line.
      canSign: signingWatch.known()
    }),
    registerFailed: (envId, why) => {
      linkRefusals.note(envId, `host=${envId}`, 'peer.register', why ?? 'no answer')
      relayServer.registerFailed(envId)
      if (why?.includes(`${IDENTITY_HELD}:`)) options.identityHeld?.(envId, why.slice(why.indexOf(IDENTITY_HELD)))
    },
    onBrowserEndpoints: (id, endpoints) => peerBrowserEndpoints.receive('outbound', id, endpoints),
    onIdentity: (id, identity) => identityNotice.told(id, identity),
    // A given computer's box link: peer.register carries the device key's proof (devices/given.ts).
    proof: (envId, request) => (given?.isBox(envId) ? given.proofFor(envId, request) : null),
    // A bridge call the box carried from another of his computers (lane N3): this computer's terms for that asker.
    forwarded: {
      // Only the one box this computer's bridge calls go through, never another linked host that names the feature.
      carrier: (from) => bridgeReach.carrier() === from,
      terms: (asker, policy, permission) =>
        forwardTerms({ asker, self: selfKind(), turnedOn: fenceOpen.of(asker.environmentId), policy, permission, what: 'commands' }),
      askers: () => bridgeReach.askers(),
      selfName: () => hostLabel()
    },
    // Computer use for a box thread (remote/macComputer.ts): this Mac's host, built below.
    computerHost: () => computerHooks.current,
    computerUnavailable: () => computerUnavailable(),
    // A far answer's second check reads this computer's own kind: one of his own, given (or managed), else the giver.
    selfKind: () => (givenHost.current() ? (givenHost.own() ? 'own' : 'given') : 'giver'),
    computerLanding: (key) => bridgedLanding(join(options.dataDir ?? dirname(dbPath), 'computer'), key)
  })
  // Threads another host starts here (docs/box.md "Threads across hosts"):
  // served over the Mac's link as peer.call pushes, and on this listener as
  // thread.* requests from a registered peer. One of his own computers has no cap here but this computer's own; a given or
  // managed one's start past its cap waits in line (scheduler.ts `callerCap`).
  // One project across hosts: this host's copy of a caller's linked project,
  // found or made (projectLinks.ts), for a far start and project.ensureLinked.
  const linkedCopies: EnsureLinkedDeps = {
    listProjects: () => registry.listProjects(),
    listWorkspaces: () => registry.listWorkspaces(),
    createWorkspace: (path, opts) => registry.createWorkspace(path, undefined, opts),
    createProject: (workspaceId, name, mode, opts) => registry.createProject(workspaceId, name, mode, opts),
    linkCatalog: (args) => registry.linkCatalog(args),
    pathMap: () => harnessSync.pathMap(),
    workRoot: () => workRoot(store).root,
    home: () => homedir(),
    // D3: a host with no checkout clones the workspace's repo first; a given or managed computer only on its own word.
    cloneRepo: (repo, dest) => ghRepoClone(repo, dest, NO_GITHUB_SIGN_IN),
    repoAt: async (path) => {
      const url = await originRemoteUrl(path)
      return url ? githubRepoFromRemote(url) : null
    },
    cloneRefusal: givenCloneRefusal
  }
  // Threads see the fleet (lane N2, fleet/threads.ts): a thread lists, searches and reads his other computers' threads
  // through the box, each judged on its own host by the reader's fence; the box keeps one claim per linked project
  // and branch (fleet/claims.ts).
  const fleetBox = (): string | null => (isHomeBox() ? null : (peers.all().find((l) => l.connected && l.build?.platform === 'linux' && !l.build.worker)?.id ?? null))
  // The box by its binding (fleet/threads.ts `boundBoxOf`, as layoutSync's `accepts`): whose thread.fleet a computer
  // answers, and where it asks whether a job keeps its threads (fleet/keptJobs.ts).
  const boundBox = (): string | null =>
    boundBoxOf(peers.all().map((l) => ({ id: l.id, connected: l.connected, headless: !!l.build?.headless })), {
      isBox: isHomeBox(),
      given: !!givenHost.current(),
      setUpWith: (id) => !!given?.isBox(id),
      givesOn
    })
  const fleetPeers = (): FleetPeer[] =>
    hostsTable
      .answer()
      .hosts.filter((h) => h.environmentId !== environmentId)
      .map((h) => ({ id: h.environmentId, name: h.name, kind: kindOfRef?.(h.environmentId) ?? h.kind ?? null, online: h.link === 'up' }))
  const fleetThreads = new FleetThreads({
    environmentId,
    hostName: (id) => (id === environmentId ? hostLabel() : (hostNameOf(id) ?? id)),
    sessions: () => registry.list(),
    // A sister is no thread another computer may find or read (docs/agents/sister.md).
    session: (id) => (registry.sisterOf(id) ? null : (registry.get(id) ?? null)),
    facts: () => ({ ...scopeFactsOf(registry), host: environmentId }),
    pull: () => crossHostThreads.fleetPull(),
    projectLinkId: (id) => (id ? (registry.getProject(id)?.linkId ?? null) : null),
    search: async (query, sessionIds) =>
      (await store.searchEvents({ query, sessionIds, perThread: true, limit: INDEX_ROWS })).hits.map((h) => ({ sessionId: h.sessionId, snippet: h.snippet, ts: h.ts })),
    digest: (meta, seq) => ({ digest: registry.sisterOf(meta.id) ? '' : seq === undefined ? cappedThreadDigest(registry, meta) : threadDigestAround(registry, meta, seq, INLINE_DIGEST_MAX_CHARS) }),
    keptJob: (from, job) => keptJobs.answer(from, job),
    selfTarget: () => (isHomeBox() ? 'box' : givenHost.current() ? (givenHost.own() ? 'own' : 'given') : 'giver'),
    ...(isHomeBox() ? { peers: fleetPeers } : {}),
    call: (envId, caller, args, deadlineMs) => hostLinks.call(envId, 'thread.fleet', { caller, args }, deadlineMs),
    box: boundBox,
    workspaceOf: (session) => {
      const w = workspaceOfSession(scopeFactsOf(registry), session)
      return w ? { id: w.id, linkId: w.linkId ?? null } : null
    },
    sectorOf: (session) => workspaceOfSession(scopeFactsOf(registry), session)?.sector ?? null
  })
  setAppFleet(fleetThreads)
  // Who reads what (work/scope.ts `readAnswer`): a job's own limit, asked of its home when that is another computer.
  const keptJobs = new KeptJobs({
    environmentId,
    isBox: isHomeBox,
    workspaces: () => registry.listWorkspaces(),
    settings: (id) => store.getWorkspaceWorkSettings(id),
    kindOf: (id) => fleetPeers().find((p) => p.id === id)?.kind ?? null,
    box: boundBox,
    ask: async (host, job, ms) => {
      const caller = { environmentId, sessionId: 'reach', title: 'Keep threads to this job', permission: 'safe' } as const
      const answer = await hostLinks.call<FleetAnswer>(host, 'thread.fleet', { caller, args: { op: 'keptJob', job } }, ms)
      if (answer?.op !== 'keptJob' || typeof answer.kept !== 'boolean') throw new Error('the other computer answered something else')
      return answer.kept
    },
    mailChat: (id) => narrowedAbove(id, db),
    lineKept: (id) => keptLineOf(store.getSetting(`${LINE_PREFIX}${id}`))
  })
  setReadGate(keptJobs)
  const fleetClaims = isHomeBox() ? new FleetClaims({ store, hostName: (id) => hostNameOf(id) ?? id, peers: fleetPeers }) : null
  const branchClaims = new BranchClaimer({
    environmentId,
    session: (id) => registry.get(id) ?? null,
    linkIdOf: (s) => (s.projectId ? (registry.getProject(s.projectId)?.linkId ?? null) : null),
    local: () => fleetClaims,
    box: fleetBox,
    call: (envId, caller, args) => hostLinks.call(envId, 'thread.claim', { caller, args }, CROSS_HOST_CALL_MS),
    whisper: (id, text) => registry.whisper(id, text),
    log: (line) => console.log(`[claims] ${line}`)
  })
  const trialsServe: { current: (from: string, args: TrialArgs) => Promise<unknown> } = { current: async () => { throw new Error('this computer is still starting') } }
  const crossHostThreads = new CrossHostThreads({
    environmentId,
    // Model-test attempts this computer runs for another (the runner is made further down).
    trials: { serve: (from, args) => trialsServe.current(from, args) },
    fleet: fleetThreads,
    claims: () => fleetClaims,
    store,
    registry,
    // A far master's batch judges a prototype here by this host's own rule, and hears the looks it shows (looks.ts).
    looks: (sessionId) => currentLooks()?.held(sessionId) ?? null,
    settleLines: farSettleLines,
    ensureLinked: (args, from) => ensureLinked(linkedCopies, args, { afar: true, ...from }),
    // Start again (startAgain.ts): a thread from another's work the box keeps, its notes seeded.
    startFromWip: (wip, repo) => startFromWip(wipFromDeps(), wip, repo),
    seedNotes: (id, text) => void registry.notes.write(id, text, Date.now(), 'file'),
    environments: knownHosts,
    selfName: () => hostLabel(),
    link: peerRequest,
    links: hostLinks,
    trustWorkStarter: trustedPeer,
    pathMap: () => harnessSync.pathMap(),
    workRoot: () => workRoot(store).root,
    homes: peerHomes,
    home: () => homedir(),
    // Every Mac and PC holds a cap per caller (a PC's default for the box: 2, as a Mac's); a managed one 0, fixed.
    ...(holdsBridgeCap() ? { maxThreads: (envId: string) => macBridge.maxThreadsOf(envId) } : {}),
    ownCaller: hisOwn,
    managed: () => managedHere.current(),
    // thread.read: a reference from another host gets the digest a local one would.
    digest: (meta) => ({
      // A sister is no thread a link may read: her answers may quote another workspace.
      digest: registry.sisterOf(meta.id) ? (() => { throw new Error(`unknown session: ${meta.id}`) })() : cappedThreadDigest(registry, meta),
      projectName: meta.projectId ? (registry.getProject(meta.projectId)?.name ?? null) : null
    }),
    // A thread whose landing still runs here is not done to the batch that asks (thread.list): a read, never a change.
    landing: (id) => mergeReviews()?.landing(id) ?? null,
    // A call the box carried from another of his computers (lane E4): judged here by this computer's kind, the giver's
    // switch for that asker and the Mac bridge policy this computer gives it (shared/forwarding.ts `forwardTerms`).
    forwarded: {
      carrier: (from) => hostLinks.via(from) === 'link' && hostLinks.offers(from, FORWARD_FEATURE),
      terms: (asker, permission) =>
        forwardTerms({
          asker,
          self: selfKind(),
          turnedOn: fenceOpen.of(asker.environmentId),
          policy: macBridge.policySet(asker.environmentId),
          permission
        })
    }
  })
  crossHostThreadsRef = crossHostThreads
  // A thread another host started here waits in line at that host's cap on this one (scheduler.ts `callerCap`).
  registry.callerCap = (id) => crossHostThreads.callerCap(id)
  // A root thread made on this host for a master on another host (a plan's build, a thread a far-owned planner starts):
  // that master's host takes it into the batch before its first send (sessions.ts `create`).
  registry.joinFarMaster = (thread, starters) => crossHostThreads.joinFarMaster(thread, starters)
  // A batch's start this host took and had not made when it last stopped is placed and made now, under its id.
  queueMicrotask(() => crossHostThreads.resumeStarts())
  // A batch's publish step, served on this Mac for the box (remote/macPublish.ts):
  // the box cut and pushed the release; the Mac pulls it and runs release:publish.
  const macPublish = new MacPublish({
    hostName: hostLabel,
    environmentId,
    environments: () => listEnvironments(store).map((e) => ({ id: e.id, name: e.name })),
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? (method, params, opts) => link.request(method, params, opts) : null
    },
    cannotSign: () => signingWatch.said(false),
    publisher: hostJobs.publish
  })
  // What a publish left on the disk when the app quit under it goes at the next start (gigabytes each).
  queueMicrotask(() => void hostJobs.publish.sweepTrees())
  // A linked host's thread signs in to an add-on in this Mac's browser (addons/signInPeer.ts).
  const addonSignInMac = new AddonSignInMac({
    environments: () => listEnvironments(store).map((e) => ({ id: e.id })),
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? (method, params, opts) => link.request(method, params, opts) : null
    },
    grants: addonGrants,
    addons: addonStore,
    log: (line) => console.log(`[addon-sign-in] ${line}`)
  })
  // Every remote client socket of this host, for the relay's presence push.
  const remoteSinks = new Set<(push: ServerPush) => void>()
  // Every computer this host knows, its presence beside its newest facts: `hosts.facts`, and a `hosts` push when one
  // moved (remote/hostsTable.ts), to the sockets that asked `hosts.facts` alone.
  const hostsSinks = new Set<(push: ServerPush) => void>()
  // Copies his other computers send here (lane N6): into ~/Docket/Received, or held on the giver for his press.
  const receivedCopies = new ReceivedCopies({ home: homedir(), dataDir: options.dataDir ?? dirname(dbPath) })
  const bootAt = Date.now()
  const hostsTable = new HostsTable({
    rows: () => hostRelay.hosts(),
    self: () => {
      const p = presence.snapshot()
      return { environmentId, name: hostLabel(), platform: build.platform, link: 'up', since: bootAt, screen: p.screen, power: p.power, ...(p.saver ? { saver: true } : {}), lastSeenAt: Date.now(), build, features: [...HOST_FEATURES] }
    },
    selfFacts: () => hostFacts.snapshot(),
    order: () => store.getSetting(HOSTS_ORDER_KEY),
    marks: () => store.getSetting(HOSTS_MARKS_KEY),
    balance: () => store.getSetting(HOSTS_BALANCE_KEY),
    held: () => store.getSetting(HOSTS_HELD_KEY),
    push: (push) => {
      for (const sink of hostsSinks) sink(push)
    }
  })
  hostFacts.onChange(() => hostsTable.selfMoved())
  presence.onChange(() => hostsTable.selfMoved())
  // His order of computers or their marks moved (`hosts.set` saves them and says workspaces): the windows hear them whole.
  registry.onCatalog((kind) => kind === 'workspaces' && hostsTable.orderMoved())
  // The relay, the carrier's side (remote/relay.ts): a phone or bot paired
  // with this host reaches a host that registered with the relay offer.
  const hostRelay = new HostRelay({
    environmentId,
    transport: new PeerRelayTransport(peerCalls, environmentId),
    calls: peerCalls,
    store,
    broadcast: (push) => {
      if (push.push === 'presence') {
        hostsTable.presenceMoved(push.hosts)
        fleetOnlineMoved()
      }
      for (const sink of remoteSinks) sink(push)
    },
    pushLocal: async (req, principal) => {
      const answer = await handleRemote(req, { ...remoteContext, ceiling: principal.caps, createdBy: principal.keyId })
      if (!answer.handled) throw new Error(`${req.method} is not answered here`)
      return answer.result
    },
    // A phone or a window relayed to a Mac asks for one of that Mac's windows, or its whole screen: the Mac publishes it
    // here (video/published.ts), and his Take over of the screen is asked of the Mac (video/screenWheel.ts).
    video: async (req, lane) => {
      const caller = { principal: lane.principal, connection: lane.connection, connectionId: 'relay', alive: lane.alive }
      if (req.method === 'video.open') return { handled: true, result: await videoRpc.open(req.params, caller, (ask) => screenWheel.open(lane.envId, ask, videoPublishing)) }
      if (req.method === 'video.close') return { handled: true, result: videoRpc.close(req.params.stream, caller) }
      if (req.method === 'computer.drive' && screenEnvOf(req.params.computer)) {
        // Take over and its hand back are his press, on a relayed lane as at the door (localCaller.ts `OWNER_PRESSES`).
        const notHis = ownerPressRefusal(lane.principal, req.method, { operator: false })
        if (notHis) throw new Error(notHis)
      }
      if (req.method === 'computer.drive' && screenEnvOf(req.params.computer)) return { handled: true, result: await screenWheel.drive(lane.envId, req.params.computer, req.params.driver, videoRpc.viewerOf(lane.principal), { faceId: req.params.faceId }) }
      return { handled: false }
    },
    videoGone: (connection) => videoRelay.dropConnection(connection),
    deliverNotice: async (from, relayed) => {
      const hostId = process.env.TEMP_CODE_HUB_HOST_ID || environmentId
      // An older host sends no kind: read it off the event.
      const n = { ...relayed, kind: relayed.kind ?? (relayed.event === 'needs_you' ? ('waiting' as const) : relayed.event) }
      // One thing told on two hosts under one key reaches the phone once: a Work interrupt this host already sent is dropped.
      if (n.work && n.event === 'needs_you' && workNotifier?.toldWork(n.work)) return
      const jobs: Promise<unknown>[] = []
      // A thread its person is looking at on that host: the phones hear nothing, the webhooks everything.
      if (hub && !n.onScreen) jobs.push(hub.notify({ ...n, environmentId: from }))
      if (apns && !n.onScreen) jobs.push(pushRegistry.deliver({ ...n, environmentId: from }))
      // A webhook is told of threads: a notice of Work's has none.
      const targets = isThreadNotice(n) ? remoteAuth.webhookTargets(n.event) : []
      if (isThreadNotice(n) && targets.length > 0) jobs.push(deliverWebhooks(targets, webhookPayload(n, hostId, from)))
      await Promise.all(jobs)
    },
    contract: CONTRACT_VERSION
  })
  // Devices on a Mac (devices/hostDevices.ts, docs/box.md "Devices on the Mac"):
  // gathered on this Mac while a viewer is open, or asked of a registered Mac
  // over the peer link; the ledger join names the thread that holds each one.
  const sessionLookup = (id: string): { title: string; status: string } | null => {
    const meta = store.getSession(id)
    return meta ? { title: meta.title, status: meta.status } : null
  }
  const macDevices =
    options.devices !== undefined
      ? options.devices
      : isMacHost()
        ? new MacDevices({ environmentId, ledger: () => readSimulatorHolders(db, environmentId), session: sessionLookup })
        : null
  const hostDevices = new HostDevicesHub({
    environmentId,
    local: macDevices,
    peers: peerCalls,
    hostName: (id) => hostNameOf(id),
    ledgerFor: (id) => readSimulatorHolders(db, id),
    session: sessionLookup,
    localName: 'This Mac',
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? (method, params) => link.request(method, params) : null
    },
    environments: () => listEnvironments(store).map((e) => ({ id: e.id, name: e.name }))
  })
  // A running mac_run's output, live on its thread's tool row (macRunLive.ts).
  const macRunCalls = new MacRunCalls()
  registry.onEvent((row) => macRunCalls.observe(row))
  const macRunLive = new MacRunLive({ emit: (id, event) => registry.append(id, event), calls: macRunCalls })
  const macTokens = MacThreadTokens.fromEnv()
  // The ledger of what a thread created, here or on the Mac (threadResources.ts):
  // fed by the event stream and by every mac.run; removal runs on the owning host.
  const resources = new ThreadResources({
    db,
    environmentId,
    branches: { made: (id, branch) => void branchClaims.made(id, branch), freed: (id, branch) => void branchClaims.freed(id, branch) },
    sessions: { get: (id) => registry.get(id) },
    homeOf: (id) => (id === environmentId ? homedir() : peerCalls.homeOf(id)),
    runOn: async (hostId, thread, argv, cwd) => {
      if (hostId === environmentId) {
        const r = await runMacCommand({ argv, cwd, timeoutMs: 120_000 }).result
        return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr }
      }
      if (!peerCalls.online(hostId, MAC_BRIDGE_OFFER)) throw new OfflineError(hostId)
      const r = await peerCalls.call<MacRunResult>(
        hostId,
        'mac.run',
        { thread: { id: thread.id, title: thread.title, permission: thread.permission, ...(fencedSession(thread) ? { scope: 'work' as const } : {}) }, args: { argv, cwd, timeoutMs: 120_000 } },
        MAC_APPROVAL_WAIT_MS + 120_000 + 5_000
      )
      return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr }
    }
  })
  registry.onEvent((row) => resources.observeEvent(row), { trials: true })
  // Dev servers (docs/box.md "Dev servers on the box"): a thread's ports land in the
  // ledger (threadPorts.ts), go to every registered Mac (remote/portForward.ts), and
  // the thread hears the Mac's URL (portTail.ts).
  const listenerScanner = new SharedScanner()
  // The tail that tells a thread where its dev server is (portTail.ts), built below once its deps exist.
  let devServerTail: PortTail | null = null
  const threadPorts = new ThreadPorts({
    resources,
    environmentId,
    harnessPid: (id) => registry.harnessPid(id),
    scanner: listenerScanner,
    recorded: (ids) => devServerTail?.recorded(ids)
  })
  registry.onEvent((row) => threadPorts.observeEvent(row), { trials: true })
  // The live poll runs from boot while rows exist: a row from before a restart whose server is gone leaves on the first sweep.
  threadPorts.arm()
  const threadTitle = (id: string): string => registry.get(id)?.title ?? 'Thread'
  /** A dev run's ports (devRuns below fills it in). */
  const devPortOffers: { current: () => ForwardedPort[]; bound: (ids: string[]) => void } = { current: () => [], bound: () => {} }
  const portOffers = (): ForwardedPort[] => [
    ...resources.listAll({ kind: 'port', environmentId }).map((r) => ({
      id: r.id,
      port: Number(r.identifier),
      label: r.label,
      title: threadTitle(r.sessionId),
      sessionId: r.sessionId,
      runId: null
    })),
    ...devPortOffers.current()
  ]
  let serverWebs: WebDoors | null = null
  const portHost = new PortForwardHost({
    environmentId,
    offers: portOffers,
    macs: () => peerCalls.registeredIds(PORTS_OFFER),
    push: (id, frame) => peerCalls.push(id, frame),
    buffered: (id) => peerCalls.buffered(id),
    hostName: (id) => peerCalls.nameOf(id) ?? listEnvironments(store).find((e) => e.id === id)?.name ?? null,
    // Who sees which port: the kinds the box holds (lane N4, computerKind.ts `ports`).
    kindOf: (id) => kindOfRef?.(id) ?? null,
    // The web apps of his servers, each for the one computer it was opened on (servers/web.ts).
    only: { offers: (id) => serverWebs?.offersFor(id) ?? [], dial: (id) => (serverWebs ? serverWebs.dialForward(id) : Promise.reject(new Error('Servers is not up'))) }
  })
  // One of his own computers' side of lane N4 (remote/portSource.ts), made once the box's link is known below.
  let portSource: PortSource | null = null
  // The Dev Server button's runs (devRuns.ts): their ports join the list the Macs get.
  const devRuns = new DevRuns({
    project: (id) => registry.getProject(id),
    scanner: listenerScanner,
    forwardsOf: (id) => portHost.forwardsOf(id),
    offersChanged: () => {
      portHost.refresh()
      portSource?.refresh()
    },
    env: () => harnessEnv(),
    // One dev server per thread: its own port rows count, and Replace removes them first.
    portRowsOf: (sessionId) =>
      resources
        .list(resources.ownerOf(sessionId))
        .filter((r) => r.kind === 'port' && r.environmentId === environmentId && !r.removeRequestedAt && !notDevServer(Number(r.identifier), null, r.label))
        .map((r) => ({ id: r.id, label: r.label })),
    stopPorts: (sessionId, ids) => resources.remove(sessionId, ids)
  })
  devPortOffers.current = () => devRuns.offers()
  // The host-wide sweep (portSweep.ts): servers a background shell started, reparented to init.
  const portSweep = new PortSweep({
    resources,
    environmentId,
    scanner: listenerScanner,
    threads: () =>
      registry.listRaw({ archived: false }).map((m) => {
        const harnessPid = registry.harnessPid(m.id)
        return { id: m.id, cwd: m.cwd, harnessPid, live: harnessPid !== null || LIVE_STATUSES.has(m.status), createdAt: m.createdAt, activeAt: m.updatedAt }
      }),
    anyLive: () => registry.harnessPids().length > 0,
    claimed: (port) => devRuns.offers().some((o) => o.port === port),
    recorded: (ids) => {
      threadPorts.arm()
      devServerTail?.recorded(ids)
    }
  })
  registry.onEvent((row) => portSweep.observeEvent(row), { trials: true })
  threadPorts.onCallEnd(() => portSweep.callEnded())
  portSweep.start()
  // An agent's dev server's console (portLog.ts): its output file, else the call's output.
  const callOutputs = new Map<string, { output: string | null; at: number }>()
  const portLogs = new PortLogs({
    row: (id) => resources.get(id),
    scanner: listenerScanner,
    callFile: (row) => (row.callId ? portSweep.fileOfCall(row.callId) : null),
    callOutput: (row) => {
      if (!row.callId) return null
      const known = callOutputs.get(row.callId)
      if (known && (known.output !== null || Date.now() - known.at < 5_000)) return known.output
      const sessionId = threadPorts.sessionOfCall(row.callId) ?? row.sessionId
      let output: string | null = null
      for (const r of registry.lastEvents(sessionId, 5_000))
        if (r.event.type === 'tool-result' && r.event.callId === row.callId) output = r.event.output
      callOutputs.set(row.callId, { output, at: Date.now() })
      if (callOutputs.size > 256) callOutputs.delete(callOutputs.keys().next().value as string)
      return output
    }
  })
  // What each thread runs and whether it is alive, and the reads the Activity section's console makes (runWiring.ts).
  const { taskLogDeps, runWatch } = wireRuns({
    registry,
    // The row the registry holds in memory: asked for every run of a thread each time the thread is decorated.
    row: (id) => registry.rowOf(id),
    pastTask: (sessionId, taskId) => store.backgroundTaskItem(sessionId, taskId),
    // A shell that opened a listed dev server is silent by nature.
    serves: (sessionId, callId) => resources.list(sessionId).some((r) => r.kind === 'port' && r.callId === callId)
  })
  devPortOffers.bound = (ids) => devRuns.bound(ids)
  resources.decorate = (r) => (r.kind === 'port' && r.environmentId === environmentId ? { ...r, forwards: portHost.forwardsOf(r.id) } : r)
  resources.onChange(() => {
    portHost.refresh()
    portSource?.refresh()
  })
  peerCalls.onRegister((id, offers) => {
    if (offers.has(PORTS_OFFER)) portHost.macRegistered(id)
    // A move the box carried that a lost answer left half done, with this computer as an end (lane N5).
    if (offers.has(MOVE_FEATURE)) void sessionMover.settleRelays(id)
  })
  peerCalls.onDrop((id) => portHost.macDropped(id))
  bootMark('services-b')
  const portTail = new PortTail({
    settle: (sessionId, callId, output) => threadPorts.settle(sessionId, callId, output),
    whenBound: (ids, ms) => portHost.whenBound(ids, ms),
    forwardsOf: (id) => portHost.forwardsOf(id),
    row: (id) => {
      const r = resources.get(id)
      return r && r.removedAt === null ? r : null
    },
    running: (callId) => threadPorts.running(callId),
    sessionOfCall: (callId) => threadPorts.sessionOfCall(callId),
    portsOf: (callId) => threadPorts.portsOf(callId),
    whisper: (sessionId, text) => registry.whisper(sessionId, text),
    others: (row) => [
      ...resources
        .listAll({ kind: 'port', environmentId })
        .filter((r) => r.sessionId === row.sessionId && r.id !== row.id && r.callId !== row.callId && r.removedAt === null && !r.removeRequestedAt)
        .filter((r) => !notDevServer(Number(r.identifier), null, r.label))
        .map((r) => Number(r.identifier)),
      ...devRuns.running().flatMap((run) => (run.sessionId === row.sessionId ? run.ports.map((p) => p.port) : []))
    ]
  })
  // The process guard (processGuard.ts): a call's processes end with the call, this
  // instance's orphans are swept, and a call past the memory cap is killed with its result saying so.
  const guardInstance = guardInstanceOf(options.dataDir ?? dirname(dbPath), store, options.prodData ?? false)
  setGuardInstance(guardInstance)
  // After the instance mark: every stdio add-on server carries it beside TEMP_CODE_ADDON, so the sweep below reaps one the add-on host lost.
  await addonHost.start()
  addonGrants.start()
  /** The book of what is running here (running/book.ts), made once the load sampler is: the guard tells it what it ended. */
  const runningRef: { current: RunningBook | null } = { current: null }
  const guard = new ProcessGuard({
    ...hostGuardDeps(),
    instance: guardInstance,
    ledgerPids: () => new Set(resources.listAll({ kind: 'port', environmentId }).flatMap((r) => (r.pid ? [r.pid] : []))),
    // A command the open turn still waits on is listed too (`foreground`), and is no background call: its processes end with it.
    backgroundCalls: (id) => new Set((registry.get(id)?.background?.tasks ?? []).flatMap((t) => (t.callId && !t.foreground ? [t.callId] : []))),
    harnessPids: () => new Set(registry.harnessPids()),
    // What it ended, for the book's ended rows (running/book.ts).
    ended: (end) => runningRef.current?.guardEnded(end),
    threadOfHarness: (pid) => [...registry.liveIds()].find((id) => registry.harnessPid(id) === pid) ?? null,
    capBytes: () => {
      const mb = Number(store.getSetting(MEMORY_CAP_SETTING))
      return mb > 0 ? mb * 1024 * 1024 : DEFAULT_CALL_CAP_BYTES
    },
    ownPid: process.pid
  })
  registry.onEvent((row) => guard.observeEvent(row), { trials: true })
  threadPorts.onCallEnd((sessionId, callId) => void guard.callEnded(sessionId, callId))
  // A call a steer moves to the background keeps its processes past its result (sessions.ts backgroundRunning).
  registry.callSpare = { spare: (callId) => guard.spare(callId), settled: (sessionId, callId, moved) => void guard.spareSettled(sessionId, callId, moved) }
  guard.start()
  registry.toolResultTail = async (sessionId, callId, output) => {
    const lines = [guard.tail(callId), await portTail.tail(sessionId, callId, output)].filter((l): l is string => !!l)
    return lines.length ? lines.join('\n') : null
  }
  devServerTail = portTail
  threadPorts.onCallEnd((_sessionId, callId) => portTail.callEnded(resources.listAll({ kind: 'port', environmentId }).filter((r) => r.callId === callId).map((r) => r.id)))
  portHost.onBound((ids) => {
    portTail.bound(ids)
    const owners = new Set<string>()
    for (const id of ids) {
      const r = resources.get(id)
      if (r) owners.add(r.sessionId)
    }
    for (const o of owners) resources.notify(o)
    devPortOffers.bound(ids)
  })
  // The Mac side: the hosts this machine links to forward their ports here (remote/macPorts.ts).
  const macPorts = new MacPortForwards({
    environmentId,
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? { request: (method, params, opts) => link.request(method, params, opts), buffered: () => link.buffered() } : null
    },
    hosts: () => peers.all().map((l) => ({ id: l.id, name: l.env.name, connected: l.connected })),
    enabled: (id) => store.getSetting(forwardSettingKey(id)) !== 'off',
    setEnabled: (id, on) => store.setSetting(forwardSettingKey(id), on ? 'on' : 'off'),
    // A look running at a forward is cut off from the number before the Mac lets the number go.
    release: (forward) => withdrawLookEndpoint(forwardKey(forward.id, forward.macPort))
  })
  macPorts.onChange((hosts) => {
    for (const sink of localSinks) sink({ push: 'port-forwards', hosts })
  })
  // The endpoints a look may run live at in a frame: this host's own dev servers, each only while its row's own
  // process is the port's listener, and the ports it forwards; never one of the app's own listeners (lookPorts.ts).
  setLookPorts(
    lookPortsSource({
      rows: () => resources.listAll({ kind: 'port', environmentId }),
      forwards: () => [...macPorts.held(), ...(serverWebs?.held() ?? [])],
      own: () => [ownPort, remote?.port, (runningGateway() as { port?: number } | null)?.port],
      scan: () => listenerScanner.get(1_000)
    })
  )
  // The Mac bridge's peer.register carries the offer; the host's list follows on its own.
  peerCalls.onRegister((id, offers) => {
    if (offers.has(MAC_BRIDGE_OFFER)) void resources.linkUp(id)
  })
  // How many Mac calls a paused thread's tree holds (macPause.ts): every client hears it, for the paused strip.
  const heldListeners = new Set<(push: MacHeldPush) => void>()
  const macTools = new MacTools({
    store,
    sessions: registry,
    spaceOf: (id) => registry.awayKey(id),
    landing: { getProject: (id) => registry.getProject(id), getWorkspace: (id) => registry.listWorkspaces().find((w) => w.id === id) },
    dataDir: options.dataDir ?? dirname(dbPath),
    // A bridge host registered here, or one of his computers the box lists, reached through it (lane N3).
    calls: bridgeReach,
    carried: () => bridgeReach.hosts(),
    resources,
    tokens: macTokens,
    reboot: (id) => rebootWhenSettled(registry, id, (status) => LIVE_STATUSES.has(status)),
    live: macRunLive,
    heldChanged: (sessionId, held) => {
      for (const l of heldListeners) l({ push: 'macBridge.held', sessionId, held })
    },
    awayNoticed: (sessionId, kind, what) => registry.awayNotice(sessionId, kind, what)
  })
  macToolsHooks.current = macTools
  macToolsHooks.tokens = macTokens
  // Computer use (computer/, docs/computer-protocol.md "The host"): on a Mac with a screen, one
  // tc-computer for this instance, spawned on the first call, one session per thread, the four
  // tools on every thread's app server. The binary is asked for again at every spawn and every
  // harness start, so a dev tree whose build finishes after boot still gets it.
  const computerWhy = computerUnavailable({ exists: () => true })
  let computer: ComputerHost | null = null
  let scheduler: SessionScheduler | null = null
  // The threads' computer journal (computer/history.ts): what the right panel's Computer section lists.
  let computerHistory: ComputerHistory | null = null
  if (!computerWhy) {
    const computerData = join(options.dataDir ?? dirname(dbPath), 'computer')
    const picturesFromEnv = historyPicturesFromEnv()
    const history = new ComputerHistory({
      // the one root the media, search and fence denials name: never spelled a second time
      root: computerHistoryRoot,
      log: (line) => console.log(`[computer] ${line}`),
      // the seam first (a proof's instance takes none), then Settings → Computer use's switch, on by default
      pictures: () => picturesFromEnv && store.getSetting(KEEP_PICTURES_SETTING) !== '0'
    })
    computerHistory = history
    // the switch answers before the pictures go: one found off at boot finishes what a quit may have cut short
    if (store.getSetting(KEEP_PICTURES_SETTING) === '0') void history.dropPictures()
    history.start()
    const service = new ComputerService({
      dataDir: computerData,
      env: { ...process.env, ...guardInstanceEnv() },
      trace: process.env.TEMP_CODE_COMPUTER_TRACE === '1',
      unavailable: () => computerUnavailable()
    })
    const pin = options.computerResolveApp ?? computerPinFromEnv()
    // Away by the calling thread's kind: a box thread's key on this Mac reads its box's word (MacComputer.awayFor), a thread here its row's scope.
    const computerAwayFor = (id: string): boolean => (parseMacComputerKey(id) ? macBridge.computer.awayFor(id) : registry.awayFor(id))
    const sessions = new ComputerSessions({
      service,
      registry: { get: (id) => registry.get(id), requestApproval: (id, req) => registry.requestApproval(id, req), requestCode: (id, req) => registry.requestCode(id, req), awayFor: computerAwayFor, mayUseScreen: async (id) => (parseMacComputerKey(id) ? null : ((await registry.mayUseScreen?.(id)) ?? null)) },
      store,
      dataDir: computerData,
      // A box thread's pictures (its session keyed by box and thread) land apart, only to be read back to the box.
      landing: (id) => (parseMacComputerKey(id) ? bridgedLanding(computerData, id) : join(attachmentDir(id), 'computer')),
      ...(pin ? { resolveApp: pin } : {}),
      rootOf: (id) => registry.rootSessionOf(id),
      trace: process.env.TEMP_CODE_COMPUTER_TRACE === '1',
      history
    })
    computer = { available: () => computerUnavailable() === null, sessions, service, tokens: MacThreadTokens.fromEnv(process.env, 'computer') }
    // `has.computer` is the service's grants, known once it answers: said when they change, not at the next focus.
    service.onState(() => hostFacts.focus())
    // A Work thread's held act is carried out from its row after a restart (work/outbox/ctx.ts): on this host's own screen.
    configureHeldComputer('host', {
      unavailable: () => {
        const why = computerUnavailable()
        return why ? `Computer use cannot run on this computer now (${why}). Press again once it can.` : null
      },
      run: (threadId, tool, args, pressed) => sessions.run({ threadId, pressed }, tool, args)
    })
    // A held Teams reply is posted on these sessions at the owner's press (work/browser/teamsPost.ts); loaded apart, as all of Work is.
    void besideWork(() => import('./work/browser/teamsPost')).then((m) => m.wireTeamsCarrier(sessions), (err) => console.log(`[computer] the Teams carrier did not load: ${String(err)}`))
    registry.onMeta((m) => sessions.onMeta(m))
    registry.onRemoved((ids) => void sessions.end(ids))
    // A removed thread's history goes at once, wired on its own: sessions.end also runs for an archive and an idle
    // close, which keep it. A thread that moved away keeps it too, and it goes by its 90 days alone, as a box thread's
    // history on this Mac does.
    registry.onRemoved((ids, moved) => {
      if (!moved) for (const id of ids) void history.remove(id)
    })
    setTimeout(() => void pruneStaleShots(computerData), 30_000).unref()
    // The session tier (computer/schedule.ts): only where there is a person's idle time to keep its own input out of; without it the tier stays refused.
    if (options.personIdle) {
      scheduler = new SessionScheduler({
        service,
        idle: options.personIdle,
        presence,
        held: (threadId, line) => {
          // the status line says the hold only while someone reads the call (computer/pending.ts)
          computerRpc.toolHold(threadId, line)
          sessions.setHeld(threadId, line)
        },
        threadOf: (serviceSession) => sessions.threadOfServiceSession(serviceSession)
      })
      setSessionTierGate(scheduler)
    }
  }
  // Keys, pairings and tickets for the fixed port; made here because live video's sockets check their tickets with it.
  const remoteAuth = new RemoteAuth(db)
  // The giver (devices/giver.ts): the one key that may introduce, hand off or withdraw an account;
  // the first boot of this build ends older pairing offers so the claim below is the only way in.
  const givers = new Givers(store, { getKey: (id) => remoteAuth.getKey(id), endOpenPairings: () => remoteAuth.endOpenPairings() })
  givers.cutOver(process.env.TEMP_CODE_USER_DATA && process.env.TEMP_CODE_DEVICES_UPGRADE_AT ? Number(process.env.TEMP_CODE_DEVICES_UPGRADE_AT) : undefined)
  const deviceIdentity = new DeviceIdentities()
  // The computers this Mac gave its accounts to (devices/giverDevices.ts): their letters go through the box link.
  const boxLink = () => peers.all().find((l) => l.connected && l.env.caps.includes('admin') && !l.env.caps.includes('device')) ?? null
  // One of his own computers' dev servers, offered to his other windows through the box (lane N4): its link to the box
  // is a device key's, so it is found by the box it was set up with, and it offers nothing unless it is his own.
  portSource = new PortSource({
    environmentId,
    offers: portOffers,
    offering: () => !!given?.isOwn(),
    link: () => {
      const link = peers.all().find((l) => l.connected && !!given?.isBox(l.id))
      return link ? { request: (method, params, opts) => link.request(method, params, opts), buffered: () => link.buffered() } : null
    }
  })
  // Its kind comes in the giver's letters: a computer just made his own offers what it has within the half minute.
  const portSourceLook = setInterval(() => portSource?.refresh(), 30_000)
  portSourceLook.unref()
  const giverSource: ManifestSource = { profiles: (s) => vault.profiles(s), readSecret: (s, n) => vault.readSecret(s, n) }
  const computersReadCache = new ComputersReadCache<{
    computers: ReturnType<GiverDevices['rows']>
    giver: GiverRecord | null
    box: { envId: string; name: string; holds: ReturnType<typeof boxHolds>; syncedAt: number | null } | null
    offers: Awaited<ReturnType<GiverOffers['offered']>>
  }>()
  const giverDevices = new GiverDevices({
    store,
    forgotten: (envId) => dropHostReach(envId),
    keys: () => deviceIdentity.keys(),
    source: giverSource,
    box: () => {
      const link = boxLink()
      return link ? { envId: link.id, request: <T,>(method: string, params?: unknown) => link.request<T>(method, params) } : null
    },
    changed: () => {
      computersReadCache.invalidate()
      for (const l of computersListeners) l()
    }
  })
  // The giver's fence (devices/hostRules.ts): one of his own computers starts threads here only once he turned it on.
  fenceOpen.of = (envId) => giverDevices.opened(envId)
  // A sign-in one of his own computers offered this Mac (devices/giverOffers.ts): opened here, added on his press as this Mac's own.
  const giverOffers = new GiverOffers({
    store,
    keys: () => deviceIdentity.keys(),
    computers: () => giverDevices.list(),
    box: () => boxLink(),
    onFile: (service) => vault.profiles(service),
    identify: tokenIdentity,
    save: (a) => {
      const service = a.service as ServiceId
      const { name, accountId, email, nickname, color, createdAt } = a.profile
      // A write of this Mac's own: the sync carries it to the box and the manifests to every computer. The secret
      // first; a row that cannot be written takes its secret with it, so no row is left without one.
      vault.saveSecret(service, name, a.blob, 'local')
      try {
        vault.upsertProfile(service, { name, accountId, ...(email ? { email } : {}), ...(nickname ? { nickname } : {}), ...(color ? { color } : {}), createdAt, static: true })
      } catch (err) {
        try {
          vault.deleteProfile(service, name)
        } catch {
          // the row's own error is the one to tell
        }
        throw err
      }
      accounts.nudge()
    },
    changed: () => giverOffersRef?.(''),
    pickEverywhere: (service, account) => giverDevices.pickEverywhere(service, account)
  })
  // A window hears an offer as it comes, and after his answer in any window, and reads the list again.
  // Clear `computersReadCache` first so the window's immediate `devices.computers` read never sees stale offers.
  giverOffersRef = (envId) => {
    computersReadCache.invalidate()
    toSetupWindows({ push: 'device-offer', envId })
  }
  peers.onLinkUp(() => computersReadCache.invalidate())
  // The jobs of this host's threads whose home is another computer are asked as a link comes up, so the first line that
  // names one of them has its title (fleet/keptJobs.ts `keptNow`).
  const warmKept = (): void => keptJobs.warm(registry.list().flatMap((s) => (fencedSession(s) && !s.archived ? (jobOfThread(scopeFactsOf(registry), s).job ?? []) : [])))
  peers.onLinkUp(warmKept)
  peerCalls.onRegister(warmKept)
  peers.onRemoved(() => computersReadCache.invalidate())
  /** This host's Work LifeOS session (work/lifeos/ctx.ts), once Work has started; loaded on first need. */
  const lifeosHost = async () => {
    const { lifeosHostOf } = await import('./work/lifeos/ctx')
    const host = lifeosHostOf((work ?? (await workUp)).ctx)
    if (!host) throw new Error('Work is not running on this computer')
    return host
  }
  /** Remove revokes the LifeOS sessions the setup made (setup/lifeosEnroll.ts) through this Mac's Work session. */
  const removeEnrollment = async (enrollment: string): Promise<void> => {
    const { enrollDepsOf, revokeEnrollment } = await import('./devices/setup/lifeosEnroll')
    const answer = await revokeEnrollment(enrollment, enrollDepsOf(await lifeosHost()))
    if (!answer.ok) throw new Error('this Mac\'s Work is not signed in to LifeOS')
  }
  // A revoke Remove could not make (Work off, LifeOS down, a re-paired session) goes at the next Work sign-in.
  void besideWork(() => import('./work/lifeos/ctx')).then(({ lifeosConnectedHooks }) => lifeosConnectedHooks.add(() => void giverDevices.revokeOwed(removeEnrollment)))
  /** The setup link's pushes to this host's own windows (the Allow notice, a link's state, the PC's steps). */
  const setupListeners = new Set<(push: SetupPush) => void>()
  const toSetupWindows = (push: SetupPush): void => {
    for (const l of setupListeners) l(push)
  }
  toSetupWindowsRef = toSetupWindows
  // A setup link Docket was opened with (launchLink.ts): the windows take it, once.
  onSetupLink(() => toSetupWindows({ push: 'device-setup-launch' }))
  /** A bare secret in this host's vault (addon/<name>), never a profile row. */
  const vaultSecret = (name: string) => ({
    read: () => vault.readSecret(ADDON_SERVICE, name),
    write: (raw: string) => vault.saveSecret(ADDON_SERVICE, name, raw, 'sync'),
    clear: () => vault.deleteProfile(ADDON_SERVICE, name)
  })
  // The giver's setup links (devices/setup/makeLink.ts): Make link, the proof check, Allow.
  const setupLinks = new SetupLinks({
    environmentId,
    giverName: () => hostLabel(),
    identity: () => deviceIdentity.publicIdentity(),
    box: () => {
      const link = boxLink()
      return link ? { envId: link.id, request: <T,>(method: string, params?: unknown) => link.request<T>(method, params) } : null
    },
    secrets: { read: (n) => vaultSecret(n).read(), write: (n, raw) => vaultSecret(n).write(raw), clear: (n) => vaultSecret(n).clear() },
    store,
    computers: giverDevices,
    lifeos: async (name): Promise<LifeosGrant | null> => {
      const { enrollDepsOf, mintEnrollment } = await import('./devices/setup/lifeosEnroll')
      const host = await lifeosHost()
      const answer = await mintEnrollment({ name, uses: ['desktop', 'tempcode'] }, enrollDepsOf(host))
      const state = host.session.state()
      if (!answer.ok || state.state !== 'connected') return null
      return { enrollment: answer.enrollment, owner: state.ownerId, codes: answer.codes }
    },
    // Work mounts at boot whenever it is on (`workAfter` only with it off), so unmounted is off.
    workOn: () => work?.settings.enabled() ?? false,
    // A workspace here takes the computer in its settings; one on the box, over the box link.
    addDesktop: async (workspaceId, envId) => {
      if (registry.listWorkspaces().some((w) => w.id === workspaceId)) {
        const mounted = work ?? (await workUp)
        const cur = mounted.settings.workspace(workspaceId).mayUseDesktop
        if (!cur.includes(envId)) mounted.settings.setWorkspace(workspaceId, { mayUseDesktop: [...cur, envId] })
        return
      }
      const link = boxLink()
      if (!link) throw new Error('the box is not linked')
      const cur = await link.request<{ mayUseDesktop: string[] }>('work.workspace.get', { workspaceId })
      if (!cur.mayUseDesktop.includes(envId)) await link.request('work.workspace.set', { workspaceId, patch: { mayUseDesktop: [...cur.mayUseDesktop, envId] } })
    },
    push: toSetupWindows
  })
  setupLinksRef = setupLinks
  giverDevicesRef = giverDevices
  // His press on a full key's computer page, "Change to a managed computer…" (devices/rekey.ts): the swap, and keeping it.
  const giverRekeys = new GiverRekeys({
    box: () => {
      const link = boxLink()
      const route = link?.env.routes[0]
      return link && route ? { envId: link.id, origin: originOf(route), request: <T,>(method: string, params?: unknown) => link.request<T>(method, params) } : null
    },
    computers: giverDevices,
    environmentId,
    giverName: () => hostLabel()
  })
  giverRekeysRef = giverRekeys
  const setupLinksSweep = setInterval(() => {
    setupLinks.sweep()
    void setupLinks.rediscover()
  }, 60_000)
  setupLinksSweep.unref()
  /** The giver's window hears its Computers rows change (a post, a state, a computer's ack). */
  const computersListeners = new Set<() => void>()
  // Given computers (devices/binding.ts, mailbox.ts, farewell.ts): one durable binding each, the sealed
  // letters the giver posts them, and Remove's farewell. `deviceSockets` is every remote socket by its
  // connection, for the device-mail push to a computer's proved sockets and the news to the giver's.
  const deviceSockets = new Map<number, { keyId: string; send: (push: DevicesPush) => void }>()
  const deviceBindings = new DeviceBindings(db, { inFarewell: (keyId) => remoteAuth.inFarewell(keyId), retired: (envId) => void peerIdentities.clear(envId) })
  deviceBindingsHook.current = deviceBindings
  const toGiver = (push: DevicesPush): void => {
    const keyId = givers.giver()?.keyId
    if (keyId) for (const s of deviceSockets.values()) if (s.keyId === keyId) s.send(push)
  }
  // A claim never binds the box's own id, one it saved, or one a host that is no given computer registers as (the giver's);
  // Allow asks again, for a host that came back meanwhile (F27).
  const envTaken = (envId: string): boolean => {
    if (envId === environmentId || listEnvironments(store).some((e) => e.id === envId)) return true
    const key = peerCalls.registrantOf(envId)
    return key === null || (key !== undefined && !remoteAuth.getKey(key)?.caps.includes('device'))
  }
  const deviceMailbox = new DeviceMailbox(db, {
    bindings: deviceBindings,
    taken: envTaken,
    giver: () => givers.giver(),
    auth: remoteAuth,
    toComputer: (envId, push) => {
      for (const connection of deviceBindings.connectionsOf(envId)) deviceSockets.get(connection)?.send(push)
    },
    toGiver
  })
  deviceMailboxRef = deviceMailbox
  // A sign-in one of his own computers offers the giver (devices/offers.ts): kept sealed until his press there.
  const deviceOffers = new DeviceOffers(db, { bindings: deviceBindings, giver: () => givers.giver(), toGiver })
  // A retired computer leaves this host's workspaces for good: set up again, it gets only what its new link names (F10).
  const dropHostReach = (envId: string): void => {
    const drop = (mounted: MountedWork): void => {
      try {
        mounted.settings.dropHost(envId)
      } catch (err) {
        console.log(`[devices] ${envId}: workspace reach not cleared (${(err as Error).message})`)
      }
    }
    if (work) drop(work)
    else void workUp.then(drop, () => {})
  }
  // One setup record a computer (devices/setup/run.ts): written by its own proved socket, read by the giver, gone at Remove.
  const setupRuns = new SetupRuns({ store, bindings: deviceBindings, toGiver })
  // Remove's hooks (devices/farewell.ts): what each lane drops when a computer goes, and what it last wrote that stays.
  // A later lane adds its drop here (wants, claims, forwards).
  const farewellHooks: FarewellHook[] = [
    { name: 'setup record', drop: ({ envId }) => setupRuns.drop(envId) },
    // Offers of its sign-ins it made (D4) go with it.
    { name: 'sign-in offers', drop: () => deviceOffers.sweep() },
    {
      // Its threads waiting in line here and on every other computer (E1) leave the line; one running goes to its end.
      name: 'queued threads',
      drop: ({ envId }) => {
        void crossHostThreads.dropAsker(envId).catch((err: unknown) => console.warn(`[devices] ${envId}: queued threads not dropped`, err))
        for (const id of peerCalls.registeredIds()) if (id !== envId) peerCalls.push(id, { push: 'asker-removed', envId })
      }
    },
    {
      name: 'skills and add-ons',
      wrote: ({ envId, keyId }) => {
        const keyName = remoteAuth.getKey(keyId)?.name
        const its = (w: Writer): boolean => (w.kind === 'thread' && w.environmentId === envId) || (w.kind === 'person' && !!keyName && w.key === keyName)
        return [...skillStore.list().filter((r) => its(r.writtenBy)).map((r) => `skill ${r.name}`), ...addonStore.list().filter((r) => its(r.writtenBy)).map((r) => `add-on ${r.name}`)]
      }
    },
    { name: 'harness files', wrote: ({ envId }) => harnessSync.wroteBy(envId) },
    // Update all (fleet/wants.ts): its want, the wants it asked for and the versions held after its failures.
    { name: 'fleet wants', drop: ({ envId }) => fleetWantsRef?.drop(envId) }
  ]
  const farewell = new Farewell(db, {
    bindings: deviceBindings,
    mailbox: deviceMailbox,
    auth: remoteAuth,
    dropCalls: (keyId) => peerCalls.dropKey(keyId),
    hooks: farewellHooks,
    toGiver,
    onRetired: (envId) => {
      dropHostReach(envId)
      setupRuns.drop(envId)
    }
  })
  remoteAuth.setFarewellCheck((keyId) => farewell.inFarewell(keyId))
  // Clients' Revoke, by socket or HTTP, refuses a given computer's key: only Remove ends it (F07).
  remoteAuth.setRevokeGuard((keyId) => {
    const b = deviceBindings.byKey(keyId)
    return b && b.state !== 'retired' && b.state !== 'pending' ? "refused: this key is a given computer's; Remove it under Computers on the giver" : null
  })
  // Setup links (devices/setupPairings.ts): their pairings, the claim's pending key, Cancel and the link's end.
  const setupPairings = new SetupPairings(db, {
    auth: remoteAuth,
    bindings: deviceBindings,
    toGiver,
    finishRemoval: (envId) => void farewell.finish(envId),
    taken: envTaken
  })
  remoteAuth.setSetupHooks({ revoke: (id) => setupPairings.revoke(id), sweep: () => setupPairings.expire() })
  // An old full key swapped in place for a managed computer's device key (devices/rekey.ts): offered down its own socket.
  const rekeys = new Rekeys(db, {
    auth: remoteAuth,
    bindings: deviceBindings,
    giver: () => givers.giver(),
    boxEnvId: environmentId,
    registrantOf: (envId) => peerCalls.registrantOf(envId),
    connectionOf: (envId) => peerCalls.connectionOf(envId),
    toComputer: (envId, push) => peerCalls.push(envId, push),
    toGiver,
    // A kind moved with the swap: the host list says it, the dev servers it may see and its sync options follow (as devices.kind's do).
    kindMoved: (envId) => {
      hostRelay.broadcast()
      portHost.refresh()
      peerCalls.push(envId, { push: 'sync.policy' })
    }
  })
  rekeys.sweep()
  deviceBindings.setSwaps({ fullKey: (envId, keyId) => rekeys.swapping(envId, keyId), waiting: (envId) => rekeys.waiting(envId) })
  peerCalls.onRegister((envId) => rekeys.registered(envId))
  const rekeySweep = setInterval(() => {
    rekeys.sweep()
    // A key a bare local socket made lives a day (remote/shortKeys.ts).
    for (const key of sweepShort(store, { consumedBy: (id) => remoteAuth.consumedBy(id), pairingOpen: (id) => remoteAuth.listPairings().some((p) => p.id === id), revokeKey: (id) => remoteAuth.revokeKey(id) }))
      console.log(`[remote] a key a local script made ended after a day: ${key}`)
  }, 60_000)
  rekeySweep.unref()
  // A removed computer is off the bridge's routes (devices/binding.ts mayRoute).
  peerCalls.setRoutable((envId) => deviceBindings.mayRoute(envId))
  // One of his own computers: its device key holds `own` while its live binding says so (shared/ownCaps.ts).
  remoteAuth.setOwnKey((keyId) => deviceBindings.ownKey(keyId))
  // A managed computer takes only what its fence lets through from afar (devices/managedFence.ts).
  peerCalls.setCallFence((envId, method, params) => {
    const managed = managedBound(envId)
    return managed ? managedCallRefusal(method, params, managed) : null
  })
  // Each host's kind in the host list, for words (computerKind.ts): the binding's, else the giver's key, else a full key.
  const fullKey = (keyId: string): boolean => {
    const caps = remoteAuth.getKey(keyId)?.caps ?? []
    return caps.includes('admin') && !caps.includes('device')
  }
  const kindHere = (envId: string): { kind: HostKind; managed: ManagedBy | null } | null => {
    const bound = deviceBindings.kindOf(envId)
    const keyId = peerCalls.registrantOf(envId)
    const kind = hostKind({ bound: bound?.kind ?? null, keyId, giverKeyId: givers.giver()?.keyId, fullKey: !!keyId && fullKey(keyId) })
    return kind ? { kind, managed: bound?.managed ?? null } : null
  }
  hostRelay.setKindOf(kindHere)
  kindOfRef = (envId) => kindHere(envId)?.kind ?? null
  // The box opens no page: a thread here drives one on his computer placement finds (browser/place.ts, remote.ts).
  if (isHomeBox()) {
    const placer = new BrowserPlacer({
      here: () => false,
      bridgeMac: (root) => macTools.macPeerOf(root).macPeer,
      macs: () => placeOrder(hostsTable.answer(), environmentId).macs,
      pcs: () => placeOrder(hostsTable.answer(), environmentId).pcs,
      opens: (id) => peerCalls.online(id, BROWSER_PAGES_OFFER)
    })
    const farTimings = join(options.dataDir ?? dirname(dbPath), 'browser', 'far-timings.jsonl')
    farBrowserHooks.current = new FarBrowser({
      self: () => BOX_ACTS_AS,
      kindOf: (id) => kindHere(id)?.kind ?? null,
      call: (id, method, params, ms) => peerCalls.call(id, method, params, ms),
      place: (root) => placer.far(root),
      name: (id) => hostNameOf(id) ?? id,
      workspaceOf: (root) => registry.awayKey(root),
      journal: (entry) => void mkdir(dirname(farTimings), { recursive: true }).then(() => appendFile(farTimings, `${JSON.stringify(entry)}\n`)).catch(() => {})
    })
    registry.onMeta((m) => {
      if (m.archived) placer.forget(m.id)
    })
  }
  // Checkouts as a synced kind (checkouts.ts, shared/checkouts.ts): each linked checkout read every 10 minutes and
  // fetched at most every 30 where gh is signed in, said in the facts' checkouts part; his pick of projects per computer
  // is held on the box (`checkoutsAnswer` below); Pull on his press, fast-forward only.
  const checkoutsAnswer = async (): Promise<CheckoutsList> => {
    const ids = [environmentId, ...hostsTable.answer().hosts.map((h) => h.environmentId)]
    const picks: Record<string, string[] | null> = {}
    for (const id of new Set(ids)) {
      const pick = syncPolicyBookRef?.pickOf(id) ?? null
      if (pick) picks[id] = pick
    }
    // each checkout's repo as its origin says now: the repo Clone clones from on another computer
    return checkoutsList({ projects: registry.listProjects(), workspaces: await registry.listWorkspacesFresh(), workRoot: workRoot(store).root, picks })
  }
  const checkouts = new Checkouts({
    environmentId,
    kind: () => (actsAsGiven() ? 'given' : null),
    listProjects: () => registry.listProjects(),
    signedIn: () => ghAuthToken().then(() => true, () => false),
    read: (cwd) => gitCheckoutRead(cwd),
    fetchKey: (cwd) => gitFetchKey(cwd),
    fetch: (cwd) => gitFetchQuiet(cwd),
    pull: (cwd) => gitPull(cwd),
    list: async () => {
      const box = syncPolicyBookRef ? null : policyHomeRef?.()
      return box ? await box.request<CheckoutsList>('checkouts.list', {}) : checkoutsAnswer()
    },
    moved: () => hostFacts.checkoutsMoved()
  })
  checkoutsRef = checkouts
  // One status a sync kind (remote/syncBook.ts, shared/syncStatus.ts): each leg's record rides this computer's facts;
  // sync.status is the box's answer for every computer, and sync.now runs the legs here and has the box ask the rest.
  const syncBook = new SyncBook({
    legs: [
      { kind: 'harness', records: () => harnessSync.syncRecords(), run: () => harnessSync.syncAll('manual') },
      { kind: 'memory', records: () => memorySync.syncRecords(), run: () => memorySync.syncAll('manual') },
      // Add-on rows and skills: one round with the home follows both tables.
      { kind: 'skills', records: () => storeSync.syncRecords(), run: () => storeSync.syncNow() },
      { kind: 'projects', records: () => projectSettings.syncRecords(), run: () => projectSettings.syncNow() },
      { kind: 'rules', records: () => rulesSync.syncRecords(), run: () => rulesSync.syncNow() },
      { kind: 'links', records: () => projectLinker.syncRecords(), run: () => projectLinker.syncNow() },
      { kind: 'away', records: () => awaySync.syncRecords(), run: () => awaySync.syncNow() },
      { kind: 'code', records: () => codeUpdatesRef?.syncRecords() ?? [], run: async () => codeUpdatesRef?.syncNow() },
      // This computer's own accounts with each host it links to.
      { kind: 'accounts', records: () => accountSync.syncRecords(), run: () => accountSync.syncAll() },
      { kind: 'checkouts', records: () => checkouts.records(), run: () => checkouts.syncNow() },
      // The giver's record of each computer it gives accounts, and Retry; the box's from its bindings, with nothing to run.
      {
        kind: 'accounts',
        records: () => giverDevices.syncRecords(),
        run: async (host) => {
          const hosts = host ? [host] : giverDevices.syncRecords().map((r) => r.host)
          await Promise.all(hosts.map((h) => giverDevices.retry(h)))
        }
      },
      { kind: 'accounts', records: () => bindingsStatus(deviceBindings.list()), run: async () => {} }
    ],
    box: () => boxLink(),
    hosts: () => hostsTable.answer(),
    push: (envId, frame) => peerCalls.push(envId, frame),
    moved: () => hostFacts.syncMoved()
  })
  syncBookRef = syncBook
  // Who asks sync.now, as MAY_ACT reads callers: the computer behind the socket or its key, the giver's key, else his
  // phone or browser; this host's own socket asks anything.
  const syncCaller = (principal: Principal, connection: number): Caller | null => callerSeen(principal, connection).caller
  // Sync options (remote/syncPolicy.ts): every computer's row, kept and enforced on the box alone; a computer asks it.
  const syncPolicyBook = build.headless
    ? new SyncPolicyBook({
        store,
        self: environmentId,
        kindOf: (envId) => kindOfRef?.(envId) ?? null,
        computers: () => hostsTable.answer().hosts.filter((h) => !h.own).map((h) => h.environmentId),
        push: (envId, frame) => peerCalls.push(envId, frame)
      })
    : null
  syncPolicyBookRef = syncPolicyBook
  // Update all (fleet/wants.ts): every computer's want, kept on the box alone; a computer reads its own and reports.
  const fleetWants = build.headless
    ? new FleetWantsBook({
        store,
        self: environmentId,
        kindOf: (envId) => kindOfRef?.(envId) ?? null,
        online: (envId) => hostRelay.hosts().some((h) => h.environmentId === envId && h.link === 'up'),
        push: (envId, frame) => peerCalls.push(envId, frame),
        selfMoved: () => void convergeRef?.kick()
      })
    : null
  fleetWantsRef = fleetWants
  // The computer behind a socket, by its link or its key; null for his phone, a browser or this host's own socket.
  const callerSeen = (principal: Principal, connection: number, strict = false) =>
    policyCallerOf(
      principal.kind === 'local'
        ? { local: true, keyId: null, linkEnv: null, registeredEnv: null, boundEnv: null, giverKeyId: null }
        : {
            local: false,
            keyId: principal.keyId,
            linkEnv: peerCalls.environmentOf(connection) ?? null,
            registeredEnv: peerCalls.registeredIds().find((id) => peerCalls.registrantOf(id) === principal.keyId) ?? null,
            boundEnv: deviceBindings.byKey(principal.keyId)?.envId ?? null,
            giverKeyId: givers.giver()?.keyId ?? null,
            client: principal.client ?? null
          },
      (env) => kindOfRef?.(env) ?? null,
      strict
    )
  // Who sets a sync option or a pick: as sync.now reads callers, but an unplaced key not paired as his phone is an old
  // full key; this host's own socket is the box's, which sets none.
  policyCallerRef = (principal, connection) => callerSeen(principal, connection, true).caller ?? 'box'
  const callerEnvOf = (principal: Principal, connection: number): string | null => callerSeen(principal, connection).env
  syncCallerEnvRef = callerEnvOf
  // The box's link to ask sync options of: the giver's, else a given or own computer's link to its box.
  const policyHome = () => boxLink() ?? peers.all().find((l) => l.connected && !!given?.isBox(l.id)) ?? null
  policyHomeRef = policyHome
  // Asks answered from afar (D1a, remote/farAskBook.ts, shared/farAsks.ts): what waits on each computer, shown to the
  // windows and phones that may answer it and carried down on an answer. A caller is its key's: a computer's binding,
  // the giver's key, a paired phone, else an old full key; the box's own socket and a thread's never answer.
  const farAsks = new FarAskBook({
    targetOf: (envId) => {
      const kind = kindOfRef?.(envId)
      return kind ? actingKind(kind) : null
    },
    nameOf: (envId) => hostNameOf(envId) ?? envId,
    call: (envId, args) => peerCalls.call(envId, 'mac.farDecide', { args } as never, 30_000),
    log: (line) => console.log(`[far-asks] ${line}`)
  })
  const farWho = (principal: Principal): FarWho => {
    if (principal.kind === 'local') return { caller: principal.thread ? 'thread' : 'box', own: null, by: 'this host' }
    if (principal.audience === 'mcp') return { caller: 'mcp', own: null, by: principal.name }
    const b = deviceBindings.byKey(principal.keyId)
    if (b) {
      const kind = b.state === 'active' || b.state === 'stopped' ? (deviceBindings.kindOf(b.envId)?.kind ?? 'given') : 'given'
      return { caller: kind, own: b.envId, by: hostNameOf(b.envId) ?? principal.name }
    }
    if (givers.isGiver(principal.keyId)) {
      const own = peerCalls.registeredIds().find((id) => peerCalls.registrantOf(id) === principal.keyId) ?? null
      return { caller: 'giver', own, by: givers.giver()?.name ?? principal.name }
    }
    if (principal.client === 'phone') return { caller: 'phone', own: null, by: principal.name }
    return { caller: fullKey(principal.keyId) ? 'admin' : 'given', own: null, by: principal.name }
  }
  farAsksRef = farAsks
  farWhoRef = farWho
  // Who asks for a move (lane N5), as MAY_ACT reads callers: a lane the box relays from one of his own computers, the
  // computer behind the socket or its key, the giver's key, his phone or browser; any other key may not. A box with no
  // giver yet takes a full key as his. This host's own socket is no asker (its own word); null refuses.
  const moveAskerOf = (principal: Principal, connection: number): MoveAsker | null | undefined => {
    if (principal.kind === 'local') return undefined
    if (principal.ownLane && principal.provedEnv) return { environmentId: principal.provedEnv, kind: 'own' }
    // As a sync option's set reads callers (strict), but a /ui browser session is his too.
    const seen = callerSeen(principal, connection, true)
    const caller = seen.caller === 'admin' && !seen.env && principal.sessionId ? 'phone' : seen.caller
    if (caller === null || caller === 'thread' || caller === 'box') return null
    return { environmentId: seen.env, kind: moveCallerOf(caller, !!givers.giver()) }
  }
  // A move's ends as the box knows them: itself, a computer by its kind, or one it does not know.
  const moveEnd = (id: string): MoveEnd => (id === environmentId ? 'box' : (kindOfRef?.(id) ?? null))
  /**
   * The asker of a move request from another (lane N5): a move's start is judged by mayAct for both ends on the box,
   * and a call that begins one here carries the asker as this host vouches for it, never as the caller says.
   */
  moveAsk = (req: ClientRequest, principal: Principal, connection: number): MoveAsker | undefined => {
    if (req.method !== 'session.move' && req.method !== 'session.import.begin' && req.method !== 'session.export.begin') return undefined
    const asker = moveAskerOf(principal, connection)
    if (asker === undefined) return undefined
    if (asker === null) throw new Error('forbidden: only his own computers, the giving Mac and his phone move threads')
    if (req.method === 'session.move') {
      if (isHomeBox()) {
        const why = moveRefusal({ caller: asker.kind, from: moveEnd(req.params.from ?? environmentId), to: moveEnd(req.params.to) })
        if (why) throw new Error(`forbidden: ${why}`)
      }
      return asker
    }
    // A push must come from its source. Keep the socket identity outside the wire params.
    if (req.method === 'session.import.begin') return asker
    req.params.asker = asker
    return undefined
  }
  hostRelay.setCallerOf((principal) => {
    const { caller } = farWho(principal)
    return caller === 'mcp' ? null : caller
  })
  const syncMay = (caller: Caller | null) => (envId: string): boolean => {
    if (caller === null) return true
    const kind = kindOfRef?.(envId)
    return !!kind && mayAct(caller, actingKind(kind), 'syncNow')
  }
  const devicesSweep = setInterval(() => {
    farewell.sweep()
    deviceMailbox.sweepQueue()
    deviceOffers.sweep()
  }, 60 * 60_000)
  devicesSweep.unref()
  given = new GivenComputer({
    environmentId,
    store,
    identity: deviceIdentity,
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? (method, params) => link.request(method, params) : null
    },
    refreshNow: async () => {
      // Routed now from the vault, never behind a usage ask in flight; the gateway child's copy before the answer.
      await accounts.routeNow()
      await runningGateway()?.flushAccountsChanged()
    },
    changed: () => {
      updateLayoutAccess()
      accounts.nudge()
    },
    pull: (id) => accountSync.syncWith(id),
    // Muse's serve holds the credential in memory: its handles end now, before the drop is acked (F13).
    // A Claude or Codex handle reaches the account through the gateway, whose cache is cleared next.
    endHandles: async (provider, name) => {
      if (provider === 'muse') await registry.endOnAccount(provider, name)
      else registry.rebootOnAccount(provider, name)
    },
    clearGatewayCache: (service) => runningGateway()?.credentialsChanged(service),
    dropFiles: (service, name) => {
      if (service === 'muse-code') removeGivenMuseDirs(name)
    },
    // Only what setup gave (devices/setup/gave.ts): his own Work sign-in and LifeOS reader stay (F16).
    clearLifeosToken: async () => {
      // Work's modules load only through the guarded loader or on first need (work/load.test.ts).
      const [{ clearGivenWork }, { vaultDeviceToken }] = await Promise.all([import('./devices/setup/gave'), import('./work/lifeos/deviceToken')])
      return clearGivenWork({ store, current: () => vaultDeviceToken.read()?.token ?? null, signOut: async () => (await lifeosHost()).session.signOut() })
    },
    removeSetupFolders: () => givenSetupHooks.removeSetupFolders?.(),
    lifeosReaderOff: async () => {
      const { gaveOf } = await import('./devices/setup/gave')
      if (gaveOf(store).reader) await givenSetupHooks.lifeosReaderOff?.()
    },
    haltSetup: () => setupThisPc.halt(),
    forgetSetup: () => setupThisPc.forget(),
    removeEnvironment: (id) => {
      removeEnvironment(store, id)
      peers.refresh()
    },
    sealEnvironmentKey: (id) => void sealEnvironmentKey(store, id),
    onApplied: (kind, extra) => {
      // One of his own computers takes the giver's Mac-bridge choices for the box, where it holds none of its own.
      const box = given?.state()?.box.envId
      if (kind === 'manifest' && extra?.kind === 'own' && box) {
        // The link may have come up before the box could offer code.
        codeUpdates.linkUp(box)
        void layoutSync.linkUp(box)
        void askSync.linkUp(box)
        const taken = takeOwnBridge(store, box, isWorker() ? workerBridge(extra.bridge) : extra.bridge)
        if (taken.length) console.log(`[devices] one of his own computers: took the giver's ${taken.join(', ')} for ${box}`)
      } else if (kind === 'manifest' && typeof extra?.kind === 'string' && box) {
        // No longer his own: the giver's choices it took go, so the box keeps a given computer's reach here.
        const dropped = dropOwnBridge(store, box)
        if (dropped.length) {
          console.log(`[devices] no longer one of his own computers: dropped ${dropped.join(', ')} for ${box}`)
          // What the box already holds open here ends now, as his own switch off would end it (jobs, computer sessions).
          // The two calls store 'off'; the rows go back to unset after, so a later `own` takes the giver's choices again.
          try {
            if (dropped.includes('macBridge.policy.')) {
              macBridge.setPolicy(box, 'off')
              store.setSetting(`macBridge.policy.${box}`, null)
            }
            if (dropped.includes('macBridge.computer.')) {
              macBridge.setComputer(box, false)
              store.setSetting(`macBridge.computer.${box}`, null)
            }
          } catch (err) {
            console.warn(`[devices] the box's open work here not ended: ${(err as Error).message}`)
          }
        }
      }
      // Its kind moved the keeper's default: carry the setting out again (a stored choice of his stands).
      if (kind === 'manifest' && store.getSetting(KEEPER_KEY) === null) {
        try {
          options.keeper?.apply(keeperSetting())
        } catch (err) {
          console.warn(`[keeper] not applied after the kind changed: ${(err as Error).message}`)
        }
      }
      // Its kind moved what syncs here: a PC made his own starts sending agent settings and memory at once (G3).
      if (kind === 'manifest') {
        harnessSync.start()
        memorySync.start()
        if (harnessSync.enabled()) void harnessSync.syncAll('link-up')
        if (memorySync.enabled()) void memorySync.syncAll('link-up')
      }
      setupThisPc.onApplied(kind, extra)
    },
    // A proof's fault (isolated only): TEMP_CODE_E2E_APPLY_CRASH=<step> ends the process after that apply step.
    ...(process.env.TEMP_CODE_USER_DATA && process.env.TEMP_CODE_E2E_APPLY_CRASH
      ? {
          crashAfter: (step: string) => {
            if (step !== process.env.TEMP_CODE_E2E_APPLY_CRASH) return
            // A real crash: nothing after this step runs (process.exit in Electron's main lets the apply go on).
            console.log(`[given] e2e: crashing after the ${step} step`)
            process.kill(process.pid, 'SIGKILL')
          }
        }
      : {})
  })
  // This computer set up from a link (devices/setup/useLink.ts): peek, claim, the steps.
  const setupThisPc = new SetupThisPc({
    environmentId,
    allowHttp: !!process.env.TEMP_CODE_USER_DATA,
    platform: process.platform,
    worker: isWorker(),
    home: isHomeBox() && !!options.prodData,
    fetch: (input, init) => fetch(input, init),
    identity: deviceIdentity,
    given,
    savedHosts: () => listEnvironments(store),
    saveBox: async (origin, key, envId) => {
      await addEnvironment({ store, environmentId }, { url: origin, key, sealed: true, expectId: envId })
      peers.refresh()
    },
    store,
    codes: vaultSecret(CODES_NAME),
    installLifeos: async (input, onStep) => {
      const { installLifeos, windowsInstallDeps } = await import('./devices/setup/lifeosInstall')
      // The backend this host's Work talks to: LifeOS must be on the same one, and reads its enroll file from that backend's folder.
      return installLifeos({ ...input, backend: lifeosAddress().url }, windowsInstallDeps(), onStep)
    },
    signInWork: async (input) => {
      const { signInWork, workSignInDepsOf } = await import('./devices/setup/workSignIn')
      return signInWork(input, workSignInDepsOf(await lifeosHost()))
    },
    setWork: (enabled) => void Promise.resolve(work ?? workUp).then((mounted) => mounted.settings.set({ enabled }), () => {}),
    addFolders: async (paths) => (await import('./work/files/setupFolders')).addSetupFolders(db, paths),
    push: toSetupWindows,
    name: () => hostLabel(),
    // The checklist past the link: the kind the giver gave, this computer's own sync records, its Ready for work.
    facts: async () => ({
      kind: storedKind(store),
      sync: syncBookRef ? syncBookRef.records().filter((r) => r.host === environmentId) : null,
      readiness: readinessRef ? await readinessRef.read().catch(() => null) : null
    }),
    box: (envId) => {
      const link = peers.all().find((l) => l.connected && l.id === envId)
      return link ? { request: <T,>(method: string, params?: unknown) => link.request<T>(method, params) } : null
    }
  })
  // The box key of a given computer is read from its sealed pins, never a settings row.
  sealedEnvironmentKeys.read = (id) => given?.boxKeyFor(id) ?? null
  givenComputerHooks.current = given
  // Remove takes back the folders the setup added (work/files/setupFolders.ts); Files from another window reaches only a live binding.
  givenSetupHooks.removeSetupFolders = async () => void (await import('./work/files/setupFolders')).removeSetupFolders(db)
  // …and on Windows turns LifeOS's Outlook and Teams reader off (`read: false` in its purdue.json).
  if (process.platform === 'win32')
    givenSetupHooks.lifeosReaderOff = async () => {
      const { lifeosReaderOff, windowsInstallDeps } = await import('./devices/setup/lifeosInstall')
      await lifeosReaderOff(windowsInstallDeps(), lifeosAddress().url)
    }
  // After Work's own load, as `besideWork` says.
  // Work mounts only once this is set (mountWork), so no cross-host file call meets the open default. A file
  // that cannot load is logged and Work mounts anyway: Files imports it, so Files is out then too.
  const acrossBound = workLoading
    .then(() => import('./work/files/across'))
    .then(({ setLiveBinding }) => setLiveBinding((envId) => deviceBindings.mayRoute(envId)))
    .catch((err) => console.log(`[work] Files' cross-host check did not load: ${String(err)}`))
  given.start()
  updateLayoutAccess()
  setupThisPc.resume()
  // A full key's computer taking a device key in its place (devices/rekeyHere.ts); a swap a restart cut short goes on.
  const rekeyHere = new RekeyHere({
    environmentId,
    identity: deviceIdentity,
    given: given!,
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? (method, params) => link.request(method, params) : null
    },
    // The pins keep an https origin (the farewell route is fetched from it), never the socket's wss URL.
    originOf: (id) => {
      const route = listEnvironments(store).find((e) => e.id === id)?.routes[0]
      return route ? originOf(route) : null
    },
    openProbe: (id, key) => openKeyProbe({ store, environmentId }, id, key),
    // The saved row takes the device key's caps from the box's hello, then the links open again under it.
    resave: async (id) => {
      await refreshEnvironmentKey({ store, environmentId }, id)
      peers.refresh()
    }
  })
  rekeyHereRef = rekeyHere
  void rekeyHere.resume()?.catch((err) => console.log(`[rekey] resume failed (${(err as Error).message})`))
  /**
   * The Mac's claim on a box link, before each sync (devices/giver.ts): repeats
   * answer ok, a refusal is logged and the sync runs either way. Only a Mac's
   * desktop claims, so a PC that still holds an old admin key never becomes the giver.
   */
  /** Whether this computer is the giver on a box link: a Mac's desktop holding a full key there. */
  function givesOn(id: string): boolean {
    const isolated = !!process.env.TEMP_CODE_USER_DATA
    if (!claimsGiver({ platform: process.platform, desktop: hasDesktop(), isolated, played: hostPlatform(), oldWire: process.env.TEMP_CODE_E2E_OLD_WIRE === '1' })) return false
    const link = peers.get(id)
    return !!link?.connected && link.env.caps.includes('admin') && !link.env.caps.includes('device')
  }
  const claimGiverOn = async (id: string): Promise<void> => {
    if (!givesOn(id)) return
    const link = peers.get(id)
    if (!link) return
    try {
      // The proof lets this Mac's identity move the giver record to a new box key after a re-pair (the old key revoked).
      const keyId = /^tc_([A-Za-z0-9_-]+)\./.exec(environmentKey(store, id) ?? '')?.[1]
      const proof = keyId ? signBytes(deviceIdentity.keys().signPrivate, giverMoveBytes(keyId)) : undefined
      const answer = await link.request<{ ok: boolean; error?: string }>('devices.claimGiver', { identity: deviceIdentity.publicIdentity(), name: hostLabel(), ...(proof ? { proof } : {}) })
      if (!answer.ok) console.log(`[devices] ${link.env.name}: not the giver (${answer.error})`)
      // The box link is up: every computer this Mac gave hears the whole truth again, and once a day after.
      else {
        giverDevices.startDaily()
        // An Allow a crash cut short finishes first (F11), then the whole truth.
        void setupLinks.resume().then(() => giverDevices.manifestAll())
        // Offers that waited while the box was out of reach: the windows read them now.
        giverOffersRef?.('')
        // A swap that finished while this Mac was away is kept now.
        void giverRekeys.catchUp().catch((err) => console.log(`[rekey] catch-up failed (${(err as Error).message})`))
      }
    } catch (err) {
      console.log(`[devices] ${link.env.name}: giver claim failed (${(err as Error).message})`)
    }
  }
  // Live video (video/): one relay for this host's streams, their own sockets on both servers, and the
  // sources each part of the host adds (the box's browser, tc-computer's windows, another host's publish).
  const hasDesktop = (): boolean => options.desktop ?? personsDesktop()
  // The operator's door (localCaller.ts): on a host with no window, a file only root can make lets `tc-local` act as the operator.
  const doorNow = watchDoor((): OperatorDoor => (options.operator ? (options.operator() ? { state: 'open', until: Infinity } : { state: 'shut' }) : operatorState(isHeadless())))
  const operatorDoor = (): boolean => doorNow().state === 'open'
  const videoRelay = new VideoRelay()
  const videoSockets = new VideoSockets(videoRelay, remoteAuth)
  // Servers (servers/): his external machines, kept by a service of their own.
  const serverStreams = new ServerStreams(remoteAuth)
  /** A server's tab in the pane of a job's thread; any other thread's window seats it by the thread's row alone. */
  const seatServer = async (sessionId: string, serverId: string, title: string, behind: boolean): Promise<void> => {
    const row = registry.get(registry.rootSessionOf(sessionId))
    if (!work || !row || !carriesJob(row)) return
    try {
      const { canvasStoreOf } = await import('./work/canvas/store')
      canvasStoreOf(work.ctx.db).open(row.id, { kind: 'terminal', source: { at: 'server', serverId }, title, behind })
    } catch (err) {
      console.log(`[servers] a server's tab did not open: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  const serversHost = new ServersHost({
    env: environmentId,
    build: build.version,
    runtime: options.servers ?? null,
    // The box is home; a computer with a box saved is not, whether or not its link is up.
    home: () => {
      const box = isHomeBox() ? undefined : (peers.all().find((l) => l.env.caps.includes('admin') && !l.env.caps.includes('device')) ?? peers.all().find((l) => !!given?.isBox(l.id)))
      const request = box ? peerRequest(box.id) : null
      return box ? { env: box.id, name: box.env.name, url: box.env.routes[0]?.url ?? null, request: request && ((method, params) => request(method, params, { timeoutMs: FAR_CALL_MS + 5_000 })) } : null
    },
    far: {
      mayServe: (id) => ['giver', 'own', 'admin'].includes(kindHere(id)?.kind ?? ''),
      online: (id) => peerCalls.online(id),
      name: (id) => hostNameOf(id) ?? 'the computer it is reached from',
      call: (id, args, deadlineMs) => peerCalls.call(id, SERVERS_FAR, { from: environmentId, args }, deadlineMs)
    },
    threads: {
      root: (id) => (registry.get(id) ? registry.rootSessionOf(id) : null),
      barred: (id) => {
        const row = registry.get(id)
        return !row || serversBarred(row, (up) => registry.get(up), managedHere.current() !== null)
      },
      jobs: (id) => {
        const row = registry.get(id)
        return row ? workspaceIdsOf(scopeFactsOf(registry), row, (row.projectId ? registry.getProject(row.projectId)?.workspaceId : null) ?? row.workspaceId ?? null) : []
      },
      wake: (id, line) => void (registry.get(id) && registry.deliverAgentReport(id, { agentId: 'servers', title: 'Servers', status: 'notice', text: line })),
      raise: (id, line, ask) => needsNotifier.current?.needsYou(registry.rootSessionOf(id), line, undefined, ask),
      mark: (ids) => registry.refreshMeta(ids),
      // The first use of a server puts its tab behind whatever he looks at beside a job's thread; one he closed stays closed.
      used: (id, uses, nameOf) => {
        for (const server of registry.serversUsed(id, uses)) void nameOf(server).then((name) => seatServer(id, server, name, true))
      }
    },
    streams: serverStreams,
    ports: {
      refresh: () => portHost.refresh(),
      seat: (env, id) => portHost.forwardsOf(id).find((f) => f.environmentId === env) ?? null,
      takes: (env) => peerCalls.registeredIds(PORTS_OFFER).includes(env),
      onSeat: (fn) => void portHost.onBound((ids) => ids.some((id) => id.startsWith('web:')) && fn())
    },
    judgeFile: (real, by) =>
      judgeFile(
        {
          managed: () => remoteRoots(),
          threadRoots: (id) => {
            const m = registry.get(id)
            return m ? [...(m.projectId || m.workspaceId ? [m.cwd] : []), ...attachmentDirsOf(id)].filter(Boolean) : []
          },
          fenced: (id) => {
            const m = registry.get(id)
            return !m || fencedSession(m)
          },
          denied: [computerHistoryRoot],
          secret: isOwnerSecret,
          holds: (path) => ownerHolds(path, ownerReadRules)
        },
        real,
        by
      )
  })
  serverWebs = serversHost.webs
  peers.onLinkGone((id) => serversHost.homeDown(id))
  setServerTools({ host: serversHost, env: environmentId })
  peerCalls.onRegister((id) => serversHost.farUp(id))
  peerCalls.onDrop((id) => serversHost.farDown(id))
  registry.asksElsewhere = (id) => serversHost.waitsFor(id)
  // The watch rule (shared/video/watchRule.ts) reads a viewer's key as its computer's kind on the box: a live binding's,
  // else the giver's, else an old full key. No giver on file names no giver viewer: a full key then watches as given.
  const watchKindOfKey = (keyId: string): KeyKind => {
    const b = deviceBindings.byKey(keyId)
    if (b) {
      if (b.state !== 'active' && b.state !== 'stopped') return null
      const k = deviceBindings.kindOf(b.envId)
      return { kind: k?.kind ?? 'given', sector: k?.managed?.sector ?? null }
    }
    if (givers.isGiver(keyId)) return { kind: 'giver' }
    return fullKey(keyId) ? { kind: 'admin' } : null
  }
  const videoRpc = new VideoRpc(videoRelay, remoteAuth, hasDesktop, {
    kindOfKey: watchKindOfKey,
    nameOf: (keyId) => {
      const b = deviceBindings.byKey(keyId)
      return (b ? hostNameOf(b.envId) : null) ?? (givers.isGiver(keyId) ? (givers.giver()?.name ?? null) : null)
    },
    envOf: (keyId) => deviceBindings.byKey(keyId)?.envId ?? null,
    // a tile's sector is its holder's: a Work thread's workspace's
    sectorOf: (thread) => {
      const meta = store.getSession(thread)
      if (meta?.scope !== 'work') return null
      // its Work home: the workspace, or a project's, as every Work rule reads it (work/scope.ts)
      const home = workHomeOfSession(scopeFactsOf(registry), meta)
      return home && typeof home !== 'string' ? (home.sector ?? null) : null
    }
  })
  remoteAuth.onRevoke((keyId) => videoRelay.revoke(keyId))
  remoteAuth.onFarewell((keyId) => videoRelay.revoke(keyId))
  computerHooks.current = computer
  // (the box's browser sets its own once it is wired, below)
  let previews: Pick<ComputerPreviews, 'start' | 'ack' | 'stop' | 'close' | 'dropConnection'> | null = computer ? new ComputerPreviews(computer) : null
  // A window in this machine's own computer service plays as video for its desktop (computer/videoFeed.ts).
  // One of his own computers is watched from his other computers as his desktop is, until he turns its switch off there.
  const videoRemote = (owner = false): boolean => videoRemoteOn(store.getSetting(VIDEO_REMOTE_SETTING), { owner, given: actsAsGiven() })
  const computerVideo = computer ? new ComputerVideo({ service: computer.service, sessions: computer.sessions, remote: videoRemote }) : null
  if (computerVideo) videoRpc.addSource(computerVideo)
  // The publish leg (video/published.ts, video/publisher.ts). A host asks a machine of his that holds a thread's
  // session to send the stream up; that machine does so only while he has said its windows may be watched elsewhere.
  const videoPublishing = new VideoPublishing({
    auth: remoteAuth,
    call: (mac, args, deadlineMs) => peerCalls.call(mac, 'video.publish', { from: environmentId, args }, deadlineMs),
    macOf: (thread) => {
      const mac = macTools.macPeerOf(thread).macPeer
      return mac ? { mac, key: macComputerKey(environmentId, thread) } : null
    },
    kindOf: (mac) => kindHere(mac)?.kind ?? null,
    // an own window's picture of the giver is asked only of a giver that judges it itself (giverDevices.ts `watchOpen`)
    turnedOn: (mac) => !!peers.get(mac)?.features?.includes(WATCH_OWN_FEATURE)
  })
  videoRpc.addSource(videoPublishing, 'last')
  // His Take over of a computer's whole screen, asked of that computer, and the relay's gate for his input there.
  const screenWheel = new ScreenWheel({
    call: (mac, args, deadlineMs) => peerCalls.call(mac, 'video.drive', { from: environmentId, args }, deadlineMs),
    relay: videoRelay,
    mayAsk: (mac, viewer) => videoPublishing.mayAsk(mac, viewer)
  })
  // This machine by the watch rule: a given computer, else the giver (it set computers up and is set up from none), else
  // one of his own (the giver's manifest says which, B1). On the giver an own window is the rule's "if turned on" cell:
  // he turned that computer on here (`watchOpen`, by the `viewerEnv` the box sends), and this Mac's own switch admits it.
  const watchSelf = (): ComputerKind => machineKind({ given: actsAsGiven(), setUp: givenHost.current(), gave: giverDevices.list().length > 0 })
  configureManagedKey((keyId) => watchKindOfKey(keyId)?.kind === 'managed')
  const watchHere = (viewer: PublishViewer, viewerEnv?: string): boolean =>
    judgeWatch(viewer, viewerEnv, { kind: watchSelf(), switchValue: store.getSetting(VIDEO_REMOTE_SETTING), watchOpen: (envId) => giverDevices.watchOpen(envId) })
  // This computer's whole screen for his other computers, and his Take over of it, judged here (computer/screenVideo.ts).
  const screenDrive = new ScreenDrive({
    name: () => hostLabel(),
    locked: () => presence.snapshot().screen === 'locked',
    idleS: () => options.personIdle?.getSystemIdleTime() ?? null,
    allowWhileHere: () => screenTakeoverWhileHere(store.getSetting(SCREEN_TAKEOVER_SETTING)),
    watch: watchHere,
    // his Take over takes the screen from the threads, as the VM's does: their sessions stop and their calls wait for Hand back
    stopSessions: () => {
      for (const row of computerRpc.sessions().sessions) if (row.driver !== 'owner') void computerRpc.stop(row.threadId).catch((err) => console.log(`[computer] Take over could not stop ${row.threadId}: ${String(err)}`))
    },
    wake: (threadId, notice) => void registry.deliverAgentReport(threadId, { agentId: 'computer', title: 'Computer', status: 'notice', text: notice })
  })
  configureScreenDriven((threadId) => screenDrive.refusal(threadId))
  // Hand back on a browser page wakes its thread with one line of the app's own (browser/hooks.ts).
  browserHooks.wake = (threadId, text) => void registry.deliverAgentReport(threadId, { agentId: 'browser', title: 'Browser', status: 'notice', text })
  // What a page's fence and files ask of the server (browser/hooks.ts): the thread's workspace names its sign-in jar,
  // Docket's own pages are refused by name, an upload comes only from the thread's own folders (its workspace's or its
  // project's, never a bare chat's working directory), and a download lands beside its attachments.
  // A page's downloads land outside every project tree, where no harness reads a file as instructions.
  const browserDownloads = (threadId: string): string => join(options.dataDir ?? dirname(dbPath), 'browser', 'downloads', threadId)
  browserHooks.facts = {
    workspaceKey: (threadId) => {
      // A far thread's pages (remote/browserCall.ts): one jar per calling computer, apart from every workspace's.
      const far = parseMacComputerKey(threadId)
      if (far) return browserCalls.jarOf(threadId) ?? undefined
      const m = registry.get(threadId)
      const key = m ? registry.awayKeyOf?.(m) : undefined
      // A job's thread in a repo signs in to a jar of its own: a plain thread of that repo, whose sends no hold keeps,
      // never inherits a sign-in made under one (the box's rule, browser/box/spaces.ts `browserWorkspace`).
      return key && m?.linkFrom?.by === 'thread' ? `fenced:${JSON.stringify([key, m.linkFrom.host, m.linkFrom.workspaceId])}` : key
    },
    own: (url) => {
      try {
        return isTempCodeOrigin(url, tempCodeOrigins())
      } catch {
        return false
      }
    },
    roots: (threadId) => {
      const m = registry.get(threadId)
      if (!m) return []
      return [...(m.projectId || m.workspaceId ? [m.cwd] : []), ...attachmentDirsOf(threadId), browserDownloads(threadId)].filter(Boolean)
    },
    downloads: (threadId) => (parseMacComputerKey(threadId) ? farDownloads(options.dataDir ?? dirname(dbPath), threadId) : registry.get(threadId) ? browserDownloads(threadId) : ''),
    pictures: (threadId) => {
      const m = registry.get(threadId)
      return m ? join(attachmentDir(m), 'computer') : ''
    },
    title: (threadId) => registry.get(threadId)?.title ?? ''
  }
  // A held step on a page of the pane is carried out by the engine that holds the page (browser/desktop/engine.ts). After
  // a restart no page of the last run is open, so its row is out of date.
  configureHeldComputer('page', { unavailable: () => null, run: async () => ({ steps: [], shots: [], body: HELD_STALE, isError: true, stale: true as const }) })
  // An archived thread's pages close (the engine sets the hook once it has made a page).
  registry.onMeta((m) => {
    if (m.archived) browserHooks.closeThread?.(m.id)
  })
  screenDriveRef = screenDrive
  const screenVideo = computer ? new ScreenVideo({ service: computer.service, sessions: computer.sessions, remote: videoRemote, envId: environmentId, drive: screenDrive, log: (line) => console.log(`[computer] ${line}`) }) : null
  const videoPublisher = new VideoPublisher({
    remote: videoRemote,
    watch: watchHere,
    source: { open: async (ask) => (await screenVideo?.open(ask)) ?? (await computerVideo?.open(ask)) ?? null },
    drive: screenDrive,
    urlOf: (envId) => listEnvironments(store).find((e) => e.id === envId)?.routes[0]?.url ?? null,
    link: peerRequest
  })
  // The sign on this machine while its windows are watched from elsewhere (video/watchers.ts), with his Stop.
  const videoWatchers = new VideoWatchersRpc(videoPublisher)
  /** The previews are of the box's browser, not of a person's windows: a key that may watch gets them (computer/preview.ts `previewRefusal`). */
  let boxPreviews = false
  /** The Windows VM's 4 fps picture (work/winvm/picture.ts), beside the box browser's previews, its ids its own. */
  let vmPreviews: VmPreviews | null = null
  const holds = computer ? new SessionHolds({ ...computer, banner: () => computerBannerHooks.current }) : null
  // Wire slot.onHolder(holds.holder) here once the tier scheduler lands.
  // Computer use through the Mac bridge, the box side (computer/bridge.ts): where it cannot run here, a
  // thread whose bridge names a Mac that offers it gets the four tools, carried to that Mac.
  let computerBridge: ComputerBridge | null = null
  const computerBridgeTokens = MacThreadTokens.fromEnv(process.env, 'computer')
  if (computerWhy) {
    const bridge = new ComputerBridge({
      calls: peerCalls,
      macPeerOf: (id) => macTools.macPeerOf(id).macPeer,
      loads: macTools,
      mayUseDesktop: confirmFarDesktop,
      pause: macTools.pause,
      sessions: { get: (id) => registry.get(id), list: () => registry.list() },
      spaceOf: (id) => registry.awayKey(id),
      store,
      landing: (s) => join(attachmentDir(s), 'computer'),
      macName: (id) => hostNameOf(id) ?? id,
      platformOf: (id) => peers.get(id)?.build?.platform,
      resources,
      reboot: (id) => void registry.rebootAtNextTurn(id),
      awayNoticed: (id, kind, what) => registry.awayNotice(id, kind, what),
      held: (id, line) => computerRpc.toolHold(id, line),
      // A call with no Mac chosen: placement picks one for screen work and the thread keeps it (computer/chooseMac.ts).
      chooseMac: chooseMac({
        place: (id) => crossHostAgents.place(id, MAC_HOST_ALIAS, ['screen']),
        name: (id) => hostNameOf(id) ?? id,
        may: async (id, mac) => {
          const session = registry.get(id)
          return !!session && confirmFarDesktop(session, mac)
        },
        approve: (id, req) => registry.requestApproval(id, req),
        keep: (id, mac) => void macTools.setThread(id, mac)
      }),
      trace: process.env.TEMP_CODE_COMPUTER_TRACE === '1'
    })
    // A held act on a linked Mac's screen is carried out there from its row, his press the only thing that sends it (work/outbox/ctx.ts).
    configureHeldComputer('mac', {
      unavailable: (mac) => bridge.heldUnavailable(mac),
      run: (threadId, tool, args, pressed, mac) =>
        mac ? bridge.press(threadId, tool as ComputerToolName, args, pressed, mac) : Promise.resolve({ steps: [], shots: [], body: bridge.heldUnavailable(undefined), isError: true, notSent: true as const })
    })
    peerCalls.onOffers((id, offers) => bridge.offersChanged(id, offers))
    peerCalls.onDrop((id) => bridge.linkDown(id))
    registry.onMeta((m) => bridge.onMeta(m))
    registry.onRemoved((ids) => bridge.threadsEnded(ids))
    resources.endComputer = (envId, thread, id) => bridge.end(envId, thread, id)
    computerBridge = bridge
  }
  // A code thread can use the box even when Work is off. Work calls always go through its live mount.
  if (computerWhy && process.platform === 'linux')
    void Promise.all([import('./browser/box'), import('./appMcpHttp')]).then(
      ([m, { appToolsListenerPort }]) => {
        if (closing) return
        const box = m.wireBoxBrowser({
          origins: () => m.boxOrigins(tempCodeOrigins(), ownPort, runningGateway()?.status(), appToolsListenerPort()),
          workspaceOf: (id) => m.browserWorkspace(registry.get(id), environmentId, store),
          workTools: () => work?.tools,
          reviewCaller: (sessionId, appToken) => bridgeCallRefusal('app.computer', { sessionId, appToken }) === null,
          registry,
          store,
          dataDir: options.dataDir ?? dirname(dbPath),
          videoOn: () => browserVideoOn(store.getSetting(BROWSER_VIDEO_SETTING)),
          video: { relay: videoRelay, rpc: videoRpc }
        })
        // Watch and Take over draw a box thread's page: its preview relay and its rows, on this host that has no computer use of its own.
        const spaces = m.boxSpaces()
        if (!box || !spaces) return
        // The Microsoft Forms carrier drives only this browser, on sessions of its own (work/msforms/carrier/wire.ts).
        void besideWork(() => import('./work/msforms/carrier/wire')).then((w) => w.wireMsCarrier(db, environmentId), (err) => console.log(`[msforms] the carrier did not load: ${String(err)}`))
        if (!previews) {
          previews = spaces.previews
          boxPreviews = true
        }
        computerRpc.setBox(spaces.rows)
      },
      (err) => console.log(`[box browser] did not load: ${String(err)}`)
    )
  // The Windows VM's service for Work threads, on its own computer sessions (work/winvm/vm.ts), and its picture beside
  // them (work/winvm/host.ts): its idle row, its video and its 4 fps picture; loaded apart, as all of Work is.
  if (process.platform === 'linux')
    void besideWork(() => Promise.all([import('./work/winvm/vm'), import('./work/winvm/host')])).then(
      ([m, h]) => {
        const dataDir = options.dataDir ?? dirname(dbPath)
        const vm = m.wireVm({ registry, store, dataDir })
        const picture = h.wireVmPicture({ dataDir, video: { relay: videoRelay, rpc: videoRpc }, holder: () => vm.lease.holderPane(), log: (line) => console.log(`[winvm] ${line}`) })
        // a stream the watch rule gave for one holder is asked again when the VM passes to another (a managed window's)
        vm.lease.onHolder(() => picture.rowsChanged())
        vmPreviews = picture.previews
        computerRpc.setBox(h.joinRows(vm.rows, picture))
        vm.onClick((at) => picture.click(at))
        h.wireVmDrive({ picture, lease: vm.lease, sessions: vm.rows, log: (line) => console.log(`[winvm] ${line}`) })
      },
      (err) => console.log(`[winvm] did not load: ${String(err)}`)
    )
  computerBridgeHooks.current = computerBridge
  computerBridgeHooks.tokens = computerBridge ? computerBridgeTokens : null
  bootMark('services-c')
  const computerRpc = new ComputerRpc(computer, () => computerWhy, computerBridge ? { bridge: computerBridge, tokens: computerBridgeTokens } : null, {
    setToolHold: (id, line) => registry.setToolHold(id, line)
  })
  // Take over (computer/drive.ts): what a change of the wheel stops is every session this host lists
  configureDriveSessions(computerRpc)
  // a turn that settles or pauses cancels the thread's held calls left pending on the bridge
  registry.onMeta((m) => computerRpc.onMeta(m))
  // Settings → Computer use (computer/settingsRpc.ts): the threshold, the learned apps, the grants, Try again.
  const computerSettings = new ComputerSettingsRpc({
    host: computer ? { service: computer.service, verdicts: computer.sessions.verdicts } : null,
    store,
    given: actsAsGiven,
    unavailable: () => computerUnavailable(),
    history: computerHistory,
    // "Watch from my other devices" turned off: nothing of this machine's windows goes on leaving it
    videoRemoteChanged: (on) => {
      if (!on) videoPublisher.closeAll()
    }
  })
  // Ready for work (readiness.ts): what this computer lacks to run threads with nobody at it.
  const readiness = new ReadinessReader({
    // A fix ran (a tool installed, gh signed in, the keeper on, checkouts cloned): the setup checklist shows it now.
    onForget: () => void setupThisPc.publish(),
    // The box reads its own rows and its Windows VM's; a managed computer says who administers it (G5).
    platform: process.platform !== 'linux' ? process.platform : isHomeBox() ? 'box' : isWorker() ? 'worker' : 'linux',
    managed: () => storedManaged(store),
    deploy: () => ({ installed: hostJobs.deploy.installed(), unbound: enforcesCommit() }),
    vm: () => import('./work/winvm/ready').then((m) => m.liveVmFacts()),
    dataDir: options.dataDir ?? dirname(dbPath),
    keeper: () => options.keeper?.state(keeperSetting()) ?? null,
    grants: () => computerSettings.permissions(),
    checkouts: () => projectLinker.uncopied()
  })
  readinessRef = readiness
  // Tools and the GitHub sign-in (hostTools.ts, lane M3): rows of the manage table, for the giver and his own computers.
  const hostTools = new HostTools({
    platform: process.platform === 'linux' && isHomeBox() ? 'box' : process.platform,
    target: () => (isHomeBox() ? 'box' : hereTarget()),
    run: brokerRun,
    spawn: (file, args, env) => spawnClean(file, args, { env, stdio: 'pipe' }),
    env: harnessEnv,
    onInstalled: () => {
      forgetLoginPath()
      readiness.forget()
    }
  })
  // The Computer section's reads (computer/historyRpc.ts): this desktop's own socket only.
  const computerHistoryRpc = computerHistory ? new ComputerHistoryRpc(computerHistory) : null
  // The box side: a thread here starting or spawning on a registered Mac,
  // reached by the app tools (apptools.ts, orchestration.ts).
  // Notices name this host as the environment switcher does.
  registry.hostName = () => hostname()
  // What `mac` means for a thread start, a publish and an add-on sign-in (remote/macChoice.ts): the default Mac is the giver's.
  // His order of computers and the Mac releases run on (`hosts.*`, homed on the box by rulesSync).
  const macs = macChoice({
    calls: peerCalls,
    giverKey: () => givers.giver()?.keyId ?? null,
    order: () => registry.getHostSettings()?.order ?? [],
    releaseMac: () => registry.getHostSettings()?.releaseMac ?? null
  })
  // The computers he may order, as this host knows them when it is the home (remote/hostComputers.ts): his own by kind.
  const computersHere = (): OrderComputer[] =>
    hostComputers({
      environmentId,
      name: () => hostLabel(),
      platform: build.platform,
      calls: peerCalls,
      kindOf: (envId) => kindHere(envId)?.kind ?? null,
      order: () => registry.getHostSettings()?.order ?? [],
      store
    })
  // A follower's last answer from the home, shown while the home is away.
  let homeComputers: OrderComputer[] = []
  let homeDefaultOrder: string[] = []
  const crossHostAgents = new CrossHostAgents({
    environmentId,
    home: () => isHomeBox(),
    carrier: (from) => hostLinks.via(from) === 'link' && hostLinks.offers(from, FORWARD_FEATURE),
    store,
    sessions: registry,
    links: hostLinks,
    link: peerRequest,
    macPeerOf: (id) => macTools.macPeerOf(id).macPeer,
    macs,
    hostName: hostNameOf,
    // Placement reads every computer's presence, facts and kind, and his order (placement.ts).
    hosts: () => hostsTable.answer(),
    workRoot: () => workRoot(store).root,
    projectLink: (projectId) => registry.projectLinkFacts(projectId),
    // A batch child on another host landing, or changing state: the engine here (batch.ts) decides and reviews.
    landing: (l) => batchRuns.remoteLanding(l),
    batchChanged: (masterId) => {
      batchRuns.schedule(masterId)
      // Its batch's times rest on it: looked at with the change (eta/host.ts).
      etasNow()?.waitsChanged(masterId)
      runPlansMoved?.(masterId)
    },
    said: (masterId, entry) => batchTimeline.said(masterId, entry),
    // A Work thread's subagent there carries its workspace (work/scope.ts, by way of orchestration.ts).
    workHomeOf: (session) => farWorkHomeOf(scopeFactsOf(registry), session),
    workspaceOf: (session) => {
      const w = workspaceOfSession(scopeFactsOf(registry), session)
      return w ? { id: w.id, linkId: w.linkId ?? null } : null
    },
    jobOf: (session) => wireJobOf(scopeFactsOf(registry), session),
    rulesOf: (masterId) => registry.masterRules.effectiveOf(masterId),
    rulesUnder: (parent) => registry.masterRules.rulesFor({ id: '', parentId: parent.id, masterId: null, isMaster: false })
  })
  // A master's standing rules changed (masterRules.ts): the hosts that hold threads of its batch hear.
  registry.masterRules.remote = (masterId) => void crossHostAgents.syncRules(masterId)
  setCrossHostAgents(crossHostAgents)
  // A far master answers for the threads its batch's starters here start (orchestration.ts batchMembershipOf).
  setBatchOwnerLookup((sessionId) => crossHostThreads.ownerOf(sessionId))
  setAppCrossHost(crossHostAgents)
  // `@thread:<host>:<id>` references in a message (sessions.ts send).
  registry.readForeignThread = (caller, envId, sessionId) => crossHostAgents.readThread(caller, envId, sessionId)
  registry.stopFar = (ids) => crossHostAgents.cancelQueued(ids)
  // A master's batch (batch.ts): the steps its children never run; merge_branch
  // tells it what landed. Review before merge (mergeReview.ts): merge_branch's
  // engine, one per host, the gate out of the children inside it.
  // The publish step's job and the deploy step's trigger by host: on the box the
  // Mac's Publisher over the peer link and the local trigger; on the Mac its own
  // Publisher and the box's trigger over the Mac's link (remote/peerDeploy.ts).
  // A release landing is told to the installed app (releaseAnnounce.ts).
  const peerPublish = new PeerPublish({
    environmentId,
    calls: peerCalls,
    macPeerOf: (id) => macTools.macPeerOf(id).macPeer,
    macs,
    offlineMac: (own) => {
      const id = [registry.getHostSettings()?.releaseMac, own].find((id) => id && !peerCalls.online(id))
      const name = id && (peerIdentities.of(id)?.holder.name ?? hostNameOf(id) ?? computersHere().find((c) => c.id === id)?.name)
      if (name) return name
      const giver = givers.giver()
      if (giver && !peerCalls.registeredIds().some((peer) => peerCalls.registrantOf(peer) === giver.keyId))
        return giver.name
      return id ?? null
    }
  })
  const localPublish = new LocalPublish(macPublish, { stop: () => hostJobs.publish.stop() })
  const peerDeploy = new PeerDeploy({
    links: () => listEnvironments(store).filter((e) => peers.get(e.id)?.connected).map((e) => ({ id: e.id, name: e.name })),
    link: (id) => {
      const link = peers.get(id)
      return link?.connected ? (method, params, opts) => link.request(method, params, opts) : null
    },
    log: (line) => console.log(line)
  })
  const releaseAnnouncer = new ReleaseAnnouncer({
    environmentId,
    notify: (frame) => peerCalls.notify(frame),
    links: () => peers.all().filter((l) => l.connected),
    selfUpdate: options.selfUpdate,
    log: (line) => console.log(line)
  })
  // Code-only updates (docs/agents/code-only-updates.md). A host offers the newest pack of a green commit's out/ to
  // its registered Macs (codeOffer.ts); a Mac takes one only from the one host its setting names, a saved
  // environment whose key holds admin, over a TLS link it dialed, and stages it for boot.ts (codeUpdates.ts).
  const codeOffers = new CodeOffers({
    environmentId,
    notify: (frame) => peerCalls.notify(frame),
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    log: (line) => console.log(line)
  })
  // A proof's isolated instance may name itself as a host (codeHarness.ts); never an instance on the real data.
  const harnessHost = harnessHostWanted() && !options.prodData ? HARNESS_HOST : null
  let ownPort = 0
  const codeUpdates = new CodeUpdates({
    environmentId,
    boot: options.code?.boot ?? null,
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    adminHosts: () => [
      // One of his own computers takes code from its box as his desktop does, on the giver's signed word (given.ts isOwn).
      ...listEnvironments(store).filter((e) => allows(e.caps, 'admin') || (!!given?.isOwn() && given.isBox(e.id))).map((e) => ({ id: e.id, name: e.name })),
      ...(harnessHost ? [{ id: harnessHost, name: 'This instance' }] : [])
    ],
    link: (id) => {
      if (harnessHost !== null && id === harnessHost) return selfLink(() => ownPort, options.ownerKey)
      const link = peers.get(id)
      return link?.connected ? (method, params, opts) => link.request(method, params, opts) : null
    },
    secure: (id) => (harnessHost !== null && id === harnessHost) || routeIsSecure(peers.get(id)?.route?.url),
    onStatus: options.code?.onStatus,
    log: (line) => console.log(line)
  })
  codeUpdates.start()
  codeUpdatesRef = codeUpdates
  // The Mac's display stays awake while a thread here or on a linked host is live (keepAwake.ts); a host with peers tells them its own word.
  const keepAwake = new KeepAwake({
    environmentId,
    liveCount: () => registry.runningCount(),
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    blocker: options.keepAwake?.blocker,
    power: options.keepAwake?.power,
    env: (mode) => void (process.env[KEEP_AWAKE_ENV] = mode),
    notify: (frame) => peerCalls.notify(frame),
    log: (line) => console.log(line)
  })
  peerCalls.onRegister(() => keepAwake.peerUp())
  // The home it registered with (peer.register's `home`), kept by id for the maps (remote/peerHomes.ts).
  peerCalls.onRegister((id) => {
    const home = peerCalls.homeOf(id)
    if (home) peerHomes.note(id, home)
  })
  // A host registering here (the Mac on the box) may hold the master of a thread here that asked while it was away.
  peerCalls.onRegister(() => registry.recheckWaiting())
  keepAwake.start()
  const onMac = isMacHost() && !isHeadless()
  const needsNotifier: { current: Notifier | null } = { current: null }
  // A master's timeline: its status rows and his messages, with the batch's facts between them (batchTimeline.ts).
  // Whether a master may read a thread of its batch, so a line the host writes says its title (work/scope.ts `readsNow`).
  const mayName = (masterId: string, id: string): boolean => {
    const master = registry.get(masterId)
    if (!master) return false
    const far = crossHostAgents.namesTo(master, id)
    if (far !== null) return far
    const thread = registry.get(id)
    return !!thread && readsNow(scopeFactsOf(registry), master, thread)
  }
  // A far thread's words reach a master as its record's fence says, never a guess (crossHostAgents.ts `fenceOf`).
  const batchTimeline = hostBatchTimeline(registry, store, (masterId, sessionId) => crossHostAgents.fenceOf(masterId, sessionId), mayName)
  batchTimeline.attach()
  // A master reads what its threads said and did since its last wake, as one block at its next; it starts no turn but the fresh-status wake (statusWake.ts).
  // Summarize: his press is an order to the master, whose answer archives the updates it covers (statusSummary.ts).
  const statusSummaries = new StatusSummaries({
    store,
    meta: (id) => registry.get(id),
    paused: (id) => registry.isTreePaused(id),
    statuses: async (masterId, after, limit) => {
      // Statuses stored with one time, from before the host kept them apart, get times of their own first (once).
      store.settleStatusTimes(masterId)
      const rows = await store.readRows(masterId, { read: 'status-summary', afterSeq: 0, limit, newest: true, whereSql: `ts > ${Math.floor(after)} AND json_extract(payload, '$.type') = 'status-update' AND json_extract(payload, '$.line') != ''` })
      return rows.flatMap((row) => (row.event.type === 'status-update' ? [{ at: row.ts, line: row.event.line }] : []))
    },
    lastSummary: async (masterId) => {
      const [row] = await store.readRows(masterId, { read: 'status-summary', afterSeq: 0, limit: 1, newest: true, whereSql: `json_extract(payload, '$.type') = 'status-update' AND json_extract(payload, '$.summary.through') IS NOT NULL` })
      return row?.event.type === 'status-update' ? (row.event.summary?.through ?? 0) : 0
    },
    // As a question of his: it answers no card the master may open meanwhile, and changes nothing in its work.
    send: (masterId, text, by) => void registry.queueAdd(masterId, text, { by, steer: true, ask: true, passing: true }),
    markSeen: (masterId, at) => void batchTimeline.markSeen(masterId, at, [], false),
    flush: () => store.flushEvents(),
    // A phone is a key that registered for notices: a desktop paired by key is not one.
    phone: (keyId) => pushRegistry.status(keyId).registered,
    zone: () => hisZone(store, () => workDeskZone(db))
  })
  registry.onEvent((row) => statusSummaries.row(row))
  registry.setSummaryClaim((id, order) => statusSummaries.claim(id, order))
  batchTimeline.summaryOf = (id) => statusSummaries.state(id)
  // A master's work log: its timeline with what it said to him, the cards that waited on him, its pages, its needs and
  // run plans (batchLog.ts). One Docket's master page reads it; the master's own work changes in nothing.
  const batchLog = new BatchLog({ store, meta: (id) => registry.get(id), timeline: batchTimeline, onEvent: (listener) => registry.onEvent(listener) })
  batchLog.attach()
  // A flip is written once under each master's workspace it moved: a master's timeline reads its own workspace's alone.
  away.onChange((_snapshot, change) => {
    if (!change.any) return
    for (const key of registry.masterAwayKeys()) if (change.has(key)) batchTimeline.away(key, away.on(key))
  })
  // Each run's place in its repo's merge line is kept in the settings, and the places of the runs that waited when
  // the host last stopped are read back: one that comes back goes ahead of everyone who joined since (gateQueue.ts).
  gateQueue().keepIn(store)
  const batchRuns = new Batches({
    environmentId,
    worktrees: id => resources.list(id).filter(r => r.kind === 'worktree' && r.environmentId === environmentId),
    hardware: options.machine?.copied || options.machine?.said?.hardwareUnverified ? undefined : options.machine?.said?.hardware,
    registry,
    store,
    timeline: batchTimeline,
    // The notifier comes up later in the boot; a needs-you raised before it reaches the board alone.
    needCleared: (masterId, id) => {
      batchLog.need(masterId, id, false)
      needsNotifier.current?.clearNeed(masterId, id)
    },
    needsYou: (masterId, item) => {
      batchLog.need(masterId, item.id, true, item.title)
      needsNotifier.current?.needsYou(masterId, item.title, item.id)
    },
    // A release of the batch: the landed asks of the threads it landed shipped in it (askList.ts).
    released: (version, landed) => void askReleased(askBook, landed.map(askThreadOf).filter((t): t is NonNullable<typeof t> => !!t), version),
    checkPick: recipePickProblem,
    deploy: onMac && !hostJobs.deploy.installed() ? peerDeploy : hostJobs.deploy,
    publish: onMac ? localPublish : peerPublish,
    announce: (version) => releaseAnnouncer.announce(version),
    version: build.version,
    // The publish step reads the feed before it asks a Mac and before it says failed (shared/releaseFeed.ts), and
    // here, off the Mac, builds a release's Windows files from its tag when the Mac's pass left them out (publishWin.ts).
    releaseState: (version, verifyWindows) => releaseState(version, { verifyWindows }),
    ...(onMac
      ? {}
      : {
          windowsHalf: new WindowsHalf({
            root: join(treesRootOf(options.dataDir ?? dirname(dbPath)), 'publish'),
            trees: releaseTrees,
            shell: (run, cwd, onLine) => spawnShellStep(run, cwd, onLine)
          }),
          relay: new PublishRelay({ shell: spawnShellStep })
        }),
    // A child whose landing still runs (a steer took its merge_branch call away) is not done: the batch waits for the branch.
    landing: (id) => mergeReviews()?.landing(id) ?? null,
    // A branch the batch held lands at its end as a landing does: rebased and gated again once an earlier one has moved the target.
    // A batch's gate judges its commit in the app's own clean checkout of it, under the landings' lock (mergeReview.ts).
    gateTree: (cwd, sha) => mergeReviews()?.gateTree(cwd, sha) ?? Promise.reject(new Error('the landing engine is not running')),
    // A project's ship steps, his alone, read on the job's home (work/projects/filing.ts `shipOf`, docs/agents/master-threads.md).
    ship: (projectId, session) => {
      const project = registry.getProject(projectId)
      return project ? (registry.workspaceShip?.(project, session) ?? null) : null
    },
    landHeld: (thread, hold, opts) => mergeReviews()?.landHeld(thread, hold, opts) ?? (opts.atTurn?.(), fastForwardMerge(hold.cwd, hold.branch, hold.target, hold.push, hold.head, atFirstWrite(opts.live)).then((r) => ({ ...r, rebased: false }))),
    // A prototype's looks: one that watches only its preview has stopped, and Archive done leaves one showing unpicked looks (looks.ts).
    looks: (sessionId) => threadLooks.held(sessionId),
    // The batch's children on other hosts (crossHostAgents.ts): counted, paused, archived over their links.
    remote: {
      children: (masterId) => crossHostAgents.batchChildren(masterId),
      archiveMember: (id, req) => crossHostAgents.archiveMember(id, req),
      refresh: (masterId) => crossHostAgents.refreshBatch(masterId),
      peek: (masterId, ids) => crossHostAgents.peekBatch(masterId, ids),
      act: (masterId, action, ids, opts) => crossHostAgents.batchAction(masterId, action, ids, opts),
      archiveHeld: (masterId, ids) => crossHostAgents.archiveHeld(masterId, ids),
      adopt: (master, ids) => crossHostAgents.adopt(master, ids),
      movedAway: (masterId, envId, sessionId) => crossHostAgents.movedAway(masterId, envId, sessionId),
      hostName: hostNameOf,
      offers: (host, what) => hostLinks.offers(host, what),
      retry: () => crossHostAgents.retryArchives()
    },
    // move_thread (lane N5): this host's own ask, run here or carried by the box (remote/sessionMover.ts).
    move: (p) => sessionMover.move(p)
  })

  registry.setBatchNews((id) => batchRuns.needNews(id, batchTimeline.news(id)))
  registry.passFloor = (id) => batchRuns.passFloor(id)
  // Every batch is held until boot has looked at its saved row (`resumeAfterBoot`, below, after the boot resume): a
  // thread that settles before then starts no end, resumes no saved run and asks for no deploy.
  batchRuns.holdForBoot()
  batchRuns.attach()
  batchRuns.startStallWatch()
  setBatches(batchRuns)
  batchRunsRef = batchRuns
  // A host whose link reaches this one (a Mac registering with the box) is a link coming up too.
  peerCalls.onRegister((id) => void batchRuns.linkUp(id))
  registry.followBatches(batchRuns)
  // A prototype thread's looks (looks.ts): what it pinned, his pick, and the build the pick starts.
  const threadLooks = new Looks({
    registry,
    store,
    attachmentDir: (session) => attachmentDir(session),
    scale: electronScale,
    // What he wrote in the thread after its first message: his notes on the looks, for the build's brief.
    hisNotes: (sessionId) => hisNotesOf((opts) => store.readRows(sessionId, { ...opts, read: 'owner-words' }), writtenByOwner),
    // His notes on the looks go onto the thread's record or are not sent; the record itself is the receipt.
    deliver: (thread, text, by) => deliverOnRecord(registry, thread, text, by),
    hisRows: (sessionId) => hisRowsOf((opts) => store.readRows(sessionId, { ...opts, read: 'owner-words' }), writtenByOwner),
    // A look given as a page is drawn in html_preview's window.
    drawPage: async (html) => {
      const drawn = await appHtmlPreview({ html, width: LOOK_HTML_WIDTH })
      return { png: Buffer.from(drawn.png, 'base64'), contentHeight: drawn.contentHeight, capturedHeight: drawn.capturedHeight }
    },
    membership: (starter) => batchMembershipOf(starter),
    // A build of a prototype another host owns is that host's too: its master's batch there counts it.
    onBuilt: (proto, built) => crossHostThreads.carryOwner(proto.id, built.id),
    // A pin's picture may come from the worktrees the ledger recorded it making, the repos open to it, and every folder its attachments sit in.
    ownWorktrees: (sessionId) => [...resources.list(sessionId).filter((row) => row.kind === 'worktree').map((row) => row.identifier), ...registry.reposOpen(sessionId).map((repo) => repo.cwd)],
    attachmentDirs: (session) => attachmentDirsOf(session),
    // Its preview is the dev servers its own shell calls opened: any other task it watches is work (shared/looks.ts).
    previews: (sessionId) => previewCallsOf(resources.list(sessionId)),
    // A build runs on the implementer row of the recipe the prototype's master holds, where it names one.
    implementer: (proto) => {
      const batch = batchMembershipOf(proto)
      return 'masterId' in batch ? registry.masterRules.pickFor(batch.masterId, 'implementer') : undefined
    }
  })
  threadLooks.attach()
  setLooks(threadLooks)
  let resourceHome: Promise<import('./work/resources/host').ResourceHost> | undefined
  const resourceHost = () =>
    (resourceHome ??= import('./work/resources/host').then(
      ({ ResourceHost }) =>
        new ResourceHost(
          {
            db,
            host: environmentId,
            dataDir: options.dataDir ?? dirname(dbPath),
            get lifeos() {
              return work?.ctx.lifeos
            }
          },
          {
            sessions: () => registry.listRaw({ archived: undefined }),
            pagesRoot: htmlRenderRoot,
            pageTitles: (id) => madeTitles.of(id),
            rows: (id, opts) => store.readRows(id, { ...opts, read: 'resource' }),
            lastSeq: (id) => store.lastSeq(id),
            attachments: (id) => attachmentDirsOf(id),
            looks: (id) => threadLooks.get(id),
            ownFile: (id, path) => threadLooks.ownFile(callerOf(registry, id), path),
            checkouts: (id) => registry.reposOpen(id).map((repo) => repo.cwd),
            work: async () => (work ?? (await workUp)).ctx
          }
        )
    ))
  registry.resourceHost = resourceHost
  // A master's page is listed with what it was about: its rows say so as they land. Only a host that has filed a page is told.
  registry.onEvent((row) => {
    if (row.event.type === 'tool-result' || row.event.type === 'turn-complete') void resourceHome?.then((host) => host.heard(row)).catch(() => {})
  })
  // Masters' pages from before they were listed by themselves, once the start is over (docs/agents/resources.md).
  const olderPages = setTimeout(() => void resourceHost().then((host) => host.fileOlder()).catch(() => {}), OLDER_PAGES_MS)
  olderPages.unref?.()
  const saveLooks = (id: string) =>
    void resourceHost()
      .then((host) => host.looks(id, undefined, true))
      .catch(() => console.warn('[resources] Could not keep pinned pictures.'))
  threadLooks.onChange((doc) => {
    if (doc.looks.length) saveLooks(doc.sessionId)
  })
  registry.onMeta((s) => {
    if (s.threadType === 'prototype' && s.status === 'idle' && threadLooks.get(s.id).looks.length) saveLooks(s.id)
  })

  // A master's board in one answer (batch.board) and its pushes, only to
  // the sockets watching that master (boardDigest.ts, boardWatch.ts).
  const boardWatch = new BoardWatch(focus)
  // Expected times (eta/host.ts): a track per root thread from its rows, the model seeded from finished threads and
  // taught by what ends here, and each batch's outlook. A time that moves is a timeline fact and a line its master
  // reads at its next wake; nothing here wakes a thread or tells him.
  const localDeploy = hostJobs.deploy.installed()
  const etaBoot = Date.now()
  const etas = new Etas({
    opensAt: (meta) => {
      const provider = pickedProviderOf(meta.provider, meta.model)
      return provider ? accounts.opensAt(provider, meta.model) : null
    },
    localDeploy: () => {
      if (!localDeploy) return null
      const status = hostJobs.deploy.log.status
      // A watcher survives the restart it was watching.
      return (status.phase === 'running' || status.phase === 'pending') && status.startedAt && status.startedAt >= etaBoot
        ? status.startedAt : 'installed'
    },
    db,
    summaryMeta: (id) => {
      const row = registry.rowOf(id)
      return row && { ...row, failure: registry.foldOf(id)?.failure ?? null }
    },
    latestPost: (id) => store.statusFacts(id)?.post ?? null,
    meta: (id) => registry.get(id),
    children: (masterId) => registry.batchChildren(masterId),
    // A thread's subagents and a session's parents, from the index's own rows: no decoration for a status or a parent id.
    agents: (parentId) => registry.childRows(parentId),
    row: (id) => registry.rowOf(id),
    archived: (masterId) => batchRuns.archivedLandings(masterId),
    passFloor: (masterId) => batchRuns.passFloor(masterId),
    done: (meta) => batchRuns.threadDone(meta),
    eachLanding: (masterId) => batchRuns.eachLanding(masterId),
    beside: (masterId) => batchRuns.beside(masterId),
    readRows: (sessionId) => store.readRows(sessionId, { afterSeq: 0, limit: TRACK_ROWS_MAX, whereSql: TRACK_ROWS_SQL, payloadSql: TRACK_PAYLOAD_SQL, read: 'eta' }),
    onEvent: (listener) => registry.onEvent(listener),
    onMeta: (listener) => registry.onMeta((meta) => {
      try { waitsFor(db).batch(meta, Date.now()) } catch (error) { console.warn('[eta] batch wait', error) }
      listener(meta)
    }),
    onRemoved: (listener) => registry.onRemoved(listener),
    gateAhead: (sessionId) => gateQueue().aheadOf(sessionId),
    gateAheadRuns: (sessionId) => gateQueue().aheadRuns(sessionId),
    // The thread's repo's line: its landing waits behind that repo's runs alone.
    gateLine: (sessionId) => {
      const cwd = registry.get(sessionId)?.cwd
      return cwd ? gateQueue().line(lineName(cwd)) : []
    },
    load: () => loadavg()[0],
    gateRunning: (sessionId) => gateQueue().runningFor(sessionId),
    stepQueue: (masterId, stepId) => gateQueue().stateOf(stepRunKey(masterId, stepId)),
    slots: () => {
      const { cap, running } = admission.state()
      return { cap, running, live: registry.scheduler.live() }
    },
    landingLeft: (masterId) => batchRuns.landingLeft(masterId),
    afterMet: (meta) => registry.scheduler.afterState(meta).met,
    line: () => registry.scheduler.line(),
    // A thread marked to land nothing (landsNothing.ts) owes no checks, whatever its type.
    lands: (masterId, thread) => (store.getSetting(`${NO_MERGE_PREFIX}${thread.id}`) !== null ? null : batchRuns.owesChecks(masterId, thread)),
    steps: (masterId) => batchRuns.stepsOf(masterId),
    openMasters: () => batchRuns.openMasters(),
    batchOpen: (masterId) => batchRuns.batchOpen(masterId),
    subOpen: (meta) => batchRuns.subBatchOpen(meta),
    mergeOwed: (masterId) => batchRuns.mergeOwed(masterId),
    reviewRule: (meta) => registry.masterRules.rulesFor(meta)?.review ?? null,
    branchState: (thread) => batchRuns.branchState(thread),
    landable: (thread: LandFacts & { id?: string }) => canLand(thread) && !(thread.id && landsNoBranchHere({ ...thread, id: thread.id })),
    fact: (masterId, entry) => batchTimeline.eta(masterId, entry),
    whisper: (masterId, line) => registry.whisper(masterId, line),
    names: mayName,
    ask: (sessionId, line) => registry.whisperLive(sessionId, line, true),
    // The merge service's word on a landing in flight: a steer lets the call go and the landing runs on.
    landingLive: (sessionId) => (mergeReviews()?.landing(sessionId) ?? null) !== null,
    // The repo's line a landing joins, as `gateLine` reads it: its newest landings are kept and read by it.
    repoOf: (sessionId) => {
      const cwd = registry.get(sessionId)?.cwd
      return cwd ? lineName(cwd) : null
    },
    zone: () => hisZone(store, () => workDeskZone(db)),
    stall: (line) => recordEtaLine(line),
    // A batch's threads on other hosts: known from this host's own record, each timed by its own host over the
    // link. A host out of reach answers none, and its threads then hold the finish open.
    farKnown: (masterId) =>
      crossHostAgents.batchChildren(masterId).map((r) => {
        const id = `${r.environmentId}:${r.sessionId}`
        return { id, title: r.title, status: r.status, ...(peers.get(r.environmentId)?.connected ? {} : { down: true }), lander: canLand(farFacts(r)), landed: batchRuns.owesChecks(masterId, { id, ...farFacts(r) }) }
      }),
    farTimes: async (masterId) => {
      /** How long a host has to say where its threads stand before a read goes on without it. */
      const FAR_ANSWER_MS = 10_000
      const times: Record<string, ThreadEta> = {}
      const states: Record<string, FarState> = {}
      const answered: string[] = []
      const stating: string[] = []
      const hosts = [...new Set<string>(crossHostAgents.batchChildren(masterId).map((r) => r.environmentId))]
      // Every host at once: a slow one holds no other's answer back.
      const answers = await Promise.all(
        hosts.map(async (hostId) => {
          const link = peers.get(hostId)
          if (!link?.connected) return null
          // A host slow to say where its threads stand has not answered this read: its threads keep what it last
          // said, and the hosts that did answer are not kept waiting for it.
          let timer: NodeJS.Timeout | undefined
          const slow = new Promise<null>((resolve) => void (timer = setTimeout(() => resolve(null), FAR_ANSWER_MS)))
          return Promise.race([link.request<EtaBoardResult>('eta.board', { masterId }).catch(() => null), slow]).finally(() => clearTimeout(timer))
        })
      )
      for (const [i, answer] of answers.entries()) {
        const hostId = hosts[i]
        if (answer) answered.push(hostId)
        if (answer?.states) stating.push(hostId)
        for (const [sessionId, eta] of Object.entries(answer?.threads ?? {})) times[`${hostId}:${sessionId}`] = eta
        // Where each stands, from the host that runs it (one that does not say sends none).
        for (const [sessionId, state] of Object.entries(answer?.states ?? {})) states[`${hostId}:${sessionId}`] = state
      }
      return { times, answered, states, stating }
    }
  })
  etas.attach()
  setEtas(etas)
  // A master's run plan (docs/agents/run-plan.md): kept here, proposed by the master's plan_threads, started by the
  // host (runPlan/). It looks again when a thread of a batch moves in a way the card shows, and each 20 s besides.
  const runPlanPickOf = (masterId: string, t: PlanThread): RolePick | null => t.pick ?? registry.masterRules?.pickFor(masterId, roleOfStart(t.threadType, t.role ?? null)) ?? null
  /** Where a thread of a batch stands, by its row here: what the plan's rounds read, and what its card shows. */
  const localRunFact = (masterId: string, s: SessionMeta): RunFact => {
    const owes = batchRuns.owesChecks(masterId, s)
    const at: RunFact['at'] = s.status === 'queued' && !s.archived ? 'queued' : registry.scheduler.afterState({ after: s.id }).met ? 'rest' : 'running'
    // A turn that failed leaves its thread idle, the failure still to continue: the windows read that as failed.
    const status = s.status === 'idle' && !s.archived && registry.get(s.id)?.treeCanContinue ? 'error' : s.status
    return { at, lands: owes !== null, landed: (owes ?? 0) > 0 || batchRuns.hasLanded(masterId, s.id), sessionId: s.id, host: 'here', status, title: s.title, ...(s.archived ? { archived: true } : {}) }
  }
  /** The same by this host's record of a thread on another computer: the last state heard while that one is out of reach. */
  const farRunFact = (far: RemoteChildRecord): RunFact => {
    const rest = !far.pending && !far.placing && !far.landing && !far.resumes && (far.status === 'done' || far.status === 'idle')
    const at = far.pending || far.placing || far.status === 'queued' ? 'queued' : rest ? 'rest' : 'running'
    const stale = !rest && !crossHostAgents.hostsOnline().some((h) => h.id === far.environmentId)
    return { at, lands: canLand(farFacts(far)), landed: !!far.landedSha, ...(stale ? { stale } : {}), sessionId: far.sessionId, host: far.environmentId, status: at === 'queued' ? 'queued' : far.failed ? 'error' : far.stopped ? 'stopped' : far.status, title: far.title }
  }
  const runPlans = new RunPlans(new RunPlanStore(db), {
    now: () => Date.now(),
    pickOf: runPlanPickOf,
    runFacts: (masterId) => {
      const records = crossHostAgents.recordsFor(masterId)
      return (run) => {
        const { id, here } = records.nowAs(run.sessionId)
        const local = registry.rowOf(id)
        if (local) return localRunFact(masterId, local)
        const far = records.recordOf(id)
        // A thread of this host with no row is deleted: gone. One started on another computer with no record here is
        // not known gone (this host's record may lag a boot or a prune): it never frees a wait.
        if (!far) return here || run.host === 'here' ? { at: 'gone' } : undefined
        return farRunFact(far)
      }
    },
    members: (masterId): JoinedThread[] => {
      const pick = (r: { provider?: string | null; model?: string | null; reasoning?: string | null; context1m?: boolean | null }): RolePick | null =>
        r.model ? ({ provider: r.provider ?? undefined, model: r.model, ...(r.reasoning ? { reasoning: r.reasoning } : {}), ...(r.context1m ? { context1m: true } : {}) } as RolePick) : null
      const here = registry.batchRows(masterId).filter((s) => !registry.sisterOf(s.id))
      const ids = new Set(here.map((s) => s.id))
      const far = [...crossHostAgents.batchChildren(masterId), ...crossHostAgents.pastOf(masterId)].filter((r) => !ids.has(r.sessionId) && ids.add(r.sessionId))
      return [
        ...here.map((s) => ({ sessionId: s.id, host: 'here', title: s.title, threadType: s.threadType ?? 'chat', ...(s.isMaster ? { master: true as const } : {}), pick: pick(s), at: s.createdAt, fact: localRunFact(masterId, s) })),
        ...far.map((r) => ({ sessionId: r.sessionId, host: r.environmentId, title: r.title, threadType: (r.threadType ?? 'chat') as PlanThread['threadType'], pick: pick(r), ...(r.recordedAt !== undefined ? { at: r.recordedAt } : {}), fact: farRunFact(r) }))
      ]
    },
    word: (masterId, after) => hisWordAfter((id, opts) => store.readRows(id, { ...opts, read: 'owner-words' }), masterId, after),
    ended: (masterId) => registry.get(masterId)?.archived !== false,
    // A master he started begins its plan when it files it, unless he asked to be asked (standingRules.ts `askPlan`).
    begins: (masterId) => {
      if (registry.masterRules.effectiveOf(masterId).askPlan || asksForPlan((id) => registry.get(id), masterId)) return 'ask'
      const master = registry.get(masterId)
      return planBegins((id) => registry.get(id), (id) => runPlans.begun(id), masterId, !!master && underOwnRules(scopeFactsOf(registry), master))
    },
    masterHere: (masterId) => {
      const m = registry.get(masterId)
      return !!m?.isMaster && !m.archived
    },
    names: (t) => !t.workspaceId && !t.linkedTask,
    startedAs: (masterId, sessionId) => {
      if (registry.get(sessionId) && registry.hasUserText(sessionId)) return { host: 'here' }
      const far = crossHostAgents.recordOf(masterId, sessionId)
      return far ? { host: far.environmentId } : null
    },
    start: (masterId, t, brief, sessionId, pick) => startPlanned(registry, masterId, t, pick ?? runPlanPickOf(masterId, t), brief, sessionId),
    out: (pick) => {
      const provider = pickedProviderOf(pick.provider ?? 'claude', pick.model)
      const opens = provider ? accounts.opensAt(provider, pick.model) : null
      return opens !== null && opens > Date.now()
    },
    barOf: (masterId) => registry.masterRules?.effectiveOf(masterId).review ?? null,
    tell: (masterId, line) => registry.whisper(masterId, line),
    // A report of the host's own: it starts a turn of a master at rest, as a child's settle does.
    wake: (masterId, line) => void registry.deliverAgentReport(masterId, { agentId: 'run-plan', title: 'Run plan', status: 'notice', text: line }),
    need: (masterId, need) => batchRuns.planNeed(masterId, need),
    log: (line) => console.log(line),
    check: (caller, t) => planStartCheck(registry.get(caller.id) ?? (caller as SessionMeta), t, runPlanPickOf(caller.id, t)),
    readFile: (path, root) => readBriefFile(path, root, { holds: (real) => ownerHolds(real, ownerReadRules), secret: isOwnerSecret })
  })
  setRunPlans(runPlans)
  // The board's coming rows read the plan: each change, and each plan kept from before this boot (eta/host.ts `setRunPlan`).
  runPlans.store.onChange((plan) => etas.setRunPlan(plan.masterId, plan))
  for (const id of runPlans.store.masters()) {
    const plan = runPlans.store.get(id)
    if (plan) etas.setRunPlan(id, plan)
  }
  /** How long a go waits for its own message's row: a minute. */
  const GO_SEND_MS = GO_QUEUE_MS
  // A thread's meta moves many times a second while it works. Only a move the card shows asks for a look (its state,
  // its name, its archive, its batch), and one look per master a quarter second after the first of them.
  const runPlanPokes = new Map<string, ReturnType<typeof setTimeout>>()
  const lookSoon = (masterId: string): void => {
    if (runPlanPokes.has(masterId)) return
    runPlanPokes.set(masterId, setTimeout(() => {
      runPlanPokes.delete(masterId)
      void runPlans.touch(masterId)
    }, 250))
  }
  const batchSeen = new Map<string, { masterId: string; said: string }>()
  const offRunPlanMeta = registry.onMeta((m) => {
    // A master at rest: a go that came into the turn just ended is armed, or dropped if that turn proposed (runPlan/index.ts).
    if (m.isMaster && m.status !== 'running' && m.status !== 'starting') runPlans.rested(m.id)
    if (m.parentId) return
    const was = batchSeen.get(m.id)
    if (!m.masterId && !was) return
    const said = `${m.status}|${m.archived ? 1 : 0}|${m.title}|${m.isMaster ? 1 : 0}`
    if (was && was.masterId === m.masterId && was.said === said) return
    if (m.masterId) batchSeen.set(m.id, { masterId: m.masterId, said })
    else batchSeen.delete(m.id)
    if (was && was.masterId !== m.masterId) lookSoon(was.masterId)
    if (m.masterId) lookSoon(m.masterId)
  })
  // A landing, a hold and a sub-master's own batch say themselves through the batch, not a thread's row.
  const offRunPlanBatch = batchRuns.onChange((state) => {
    lookSoon(state.masterId)
    const above = registry.rowOf(state.masterId)?.masterId
    if (above) lookSoon(above)
  })
  runPlansMoved = (masterId) => {
    if (masterId) return lookSoon(masterId)
    // A computer came or went: every batch with threads on another one may now read otherwise.
    for (const m of registry.list()) if (m.isMaster && !m.archived && crossHostAgents.batchChildren(m.id).length) lookSoon(m.id)
  }
  peers.onLinkUp(() => runPlansMoved?.())
  const runPlanTick = setInterval(() => void runPlans.touchAll(), 20_000)
  runPlanTick.unref?.()
  // A master deleted for good takes its plan, briefs and log with it.
  const offRunPlanRemoved = registry.onRemoved((ids) => {
    for (const id of ids) {
      runPlans.forget(id)
      const was = batchSeen.get(id)
      batchSeen.delete(id)
      if (was) lookSoon(was.masterId)
    }
  })
  /**
   * A message of his sent with "go" (`runPlan.sendGo`), until its row is stored: the go is written only then, so a
   * go never stands without his message. It is bound to that one message by a mark of its own (`SendArgs.goMark`),
   * never by its words, and lives a minute: a message that sits longer in a queue, or never arrives, carries no go.
   * Every other message of his to a master takes a kept go back, by whatever road it came (a send, a queued message
   * going, a forward, a board order).
   */
  const runPlanGoSends = new Map<string, { sessionId: string; via: string; rev?: number; at: number; approved?: string[] }>()
  const offRunPlanHeard = registry.onHisText((sessionId, row) => {
    try {
      const pending = row.mark ? runPlanGoSends.get(row.mark) : undefined
      if (pending && row.mark) runPlanGoSends.delete(row.mark)
      if (pending && pending.sessionId === sessionId && goRides(pending.at, Date.now())) pending.approved = runPlans.go(sessionId, pending.via, { rev: pending.rev, midTurn: row.midTurn })
      else runPlans.heardHim(sessionId, 'message')
    } catch (err) {
      console.error('[run-plan] a go could not be noted:', err)
    }
  })
  // The batch ledger (playbook/ledger.ts): a row per batch thread's job as it ends, its 90-day fill after boot.
  // `factsOfWorkspace` and `beforeHereFor` read it from there.
  startLedger(db, { environmentId, keyOf: (id) => registry.awayKey(id), jobs: jobsFor(db) })
  const offGateRuns = gateQueue().onRun((run) => {
    etas.gateRan(run.ms, run)
    // A batch step's own run: how long it ran, for its length once the step is marked over.
    if (run.key) etas.stepRan(run.key, run.ms)
    etas.waitsChanged()
  })
  // The merge queue moved, or the checks left after a landing did: the batches' times rest on both.
  gateQueue().onChange(() => etas.waitsChanged())
  batchRuns.onTimesMoved((masterId) => {
    const finished = batchRuns.peek(masterId).finishedAt
    if (finished) etas.batchFinished(masterId, finished)
    etas.waitsChanged(masterId)
  })
  const boardDigests = hostBoardDigests(
    registry,
    store,
    (masterId) => boardWatch.watched(masterId),
    (masterId) => batchRuns.stepsOf(masterId),
    (sessionId) => gateQueue().aheadOf(sessionId),
    threadLooks,
    etas,
    (sessionId) => gateQueue().behind(sessionId)
  )
  // Rows whose time moved with a batch's forecast go out with it, in the same turn (`together`): never a head over
  // a row from the look before.
  etas.onThreads((sessionIds, together, forecast) => {
    boardDigests.waitsMoved(sessionIds)
    if (together) boardDigests.flush(forecast)
  })
  gateQueue().onChange((owners) => boardDigests.waitsMoved(owners))
  boardDigests.attach()
  registry.onRemoved((sessionIds) => boardDigests.forget(sessionIds))
  // A deleted thread's lands-nothing mark goes with it (landsNothing.ts).
  registry.onRemoved((sessionIds) => {
    for (const id of sessionIds) if (store.getSetting(`${NO_MERGE_PREFIX}${id}`) !== null) store.setSetting(`${NO_MERGE_PREFIX}${id}`, null)
  })
  batchRuns.onChange((state) => boardDigests.batchMoved(state.masterId))
  // A master's sister (docs/agents/sister.md): her reads over this host's board, log and batch threads, her tool server
  // and prompt for her harness, and her lifecycle. She is no thread of any list; only the `sister.*` calls reach her.
  const sisterReads: SisterReadDeps = {
    session: (id) => (registry.sisterOf(id) ? null : registry.get(id)),
    children: (masterId) => registry.batchChildren(masterId).filter((c) => !registry.sisterOf(c.id)),
    subagents: (id) => registry.treeIds(id).filter((x) => x !== id && !registry.sisterOf(x)).flatMap((x) => registry.get(x) ?? []),
    board: (masterId) => boardDigests.board(masterId, () => batchRuns.get(masterId)),
    boardSummary: (masterId) => boardDigests.sisterSummary(masterId, () => batchRuns.get(masterId)),
    // The master page's read, so she and he see one log (batch.log: the timeline with the master's words, cards, pages,
    // needs and run plans).
    log: (masterId, before, limit) => batchLog.page(masterId, before, limit),
    reach: (reader, thread) => registry.readReachOf(reader, thread),
    digest: (meta, seq) => (seq === undefined ? threadDigest(registry, meta) : threadDigestAround(registry, meta, seq, SISTER_READ_MAX_CHARS)),
    farRead: (master, threadId, seq) => appReadThread(registry, seq === undefined ? threadId : `${threadId}@${seq}`, master),
    search: (query, sessionIds, anyWord) => store.searchEvents({ query, sessionIds, limit: anyWord ? 20 : 40, anyWord }),
    now: () => Date.now()
  }
  const sisters = new Sisters({
    registry,
    store,
    // A withheld sector has no sister until he says (the mail chat's rule; plan call 4).
    withheld: (master) => {
      const workspaceId = master.projectId ? (registry.getProject(master.projectId)?.workspaceId ?? null) : master.workspaceId
      const sector = registry.listWorkspaces().find((w) => w.id === workspaceId)?.sector ?? null
      return sector && SISTER_WITHHELD_SECTORS.includes(sector) ? 'No sister on this job: its sector is withheld.' : null
    }
  })
  sisters.attach()
  sisterHooks.current = {
    masterOf: (id) => registry.sisterOf(id),
    server: (id, masterId) =>
      sisterServer(
        sisterReads,
        () => (registry.sisterOf(masterId) ? null : registry.get(masterId)),
        // Her one act: the master and her stamp are the host's, from her session row, never from her input.
        sisterFiler(id, (s) => registry.sisterOf(s), (s) => registry.get(s), async (master, me, title, parts) => (await resourceHost()).sisterPage(master, me, title, parts))
      ),
    prompt: (masterId) => sisterPrompt({ title: registry.get(masterId)?.title ?? 'a master' })
  }
  registry.sisterReady = () => sisterHooks.current !== null
  const headStarts = new HeadStarts({ store, notes: (id) => registry.notes.read(id).text, fill: (id) => void batchLog.fill(id) })
  headStarts.attach(registry)
  registry.sisterLead = async (id) => {
    const masterId = registry.sisterOf(id)
    const master = masterId ? registry.get(masterId) : null
    if (!master) return null
    // A head start that cannot be read costs her that block alone, never the board.
    const [head, now] = await Promise.all([headStarts.of(id, master.id).catch(() => null), batchNow(sisterReads, master)])
    return { text: head ? `${head.text}\n\n${now}` : now, heard: () => head?.heard() }
  }
  // Which sockets asked `sister.get` for which master, and whether each accepts compact `sister.delta` pushes.
  type SisterWatchEntry = { deltas: boolean; lastLegacyAt: number; legacyTimer: ReturnType<typeof setTimeout> | null; pendingLegacy: SisterExchange | null }
  const sisterWatch = new Map<number, Map<string, SisterWatchEntry>>()
  // A thread's review as the host records it today (reviews/list.ts): read, never written.
  const reviewsDeps: ReviewsDeps = {
    db,
    now: () => Date.now(),
    meta: (id) => registry.get(id),
    threads: (scope, id, archived) => {
      if (scope === 'master') return registry.batchChildren(id)
      // The Reviews page reads archived threads too: a build is often archived once it lands.
      const all = registry.listRaw(archived ? {} : { archived: false })
      return all.filter((m) => (scope === 'project' ? m.projectId === id : m.workspaceId === id))
    },
    notes: (id) => store.getSessionNotes(id)?.text ?? null,
    reviewing: (meta) => etas.reviewing(meta)
  }
  // Every unarchived master here in one answer (`batch.masters`), and every linked host's for the Mac's menu bar
  // item (mastersWatch.ts, src/main/tray.ts): asked once as a link comes up, then kept from the pushes it carries.
  // A row says while its landing runs, however its turn ended: its batch's briefs count it at work (mastersMenu.ts).
  registry.setLandingProbe((id) => (mergeReviews()?.landing(id) ?? null) !== null)
  const localMasters = (): Promise<MasterBriefs> =>
    mastersBrief({
      hostId: environmentId,
      listRaw: () => registry.listRaw({ archived: false }),
      failure: (id) => registry.foldOf(id)?.failure ?? null,
      batch: (id) => batchRuns.peek(id),
      farThreads: (id) => crossHostAgents.batchChildren(id),
      landing: (id) => (mergeReviews()?.landing(id) ?? null) !== null,
      line: (id) => boardDigests.lineOf(id),
      finish: (id) => etas.finishShown(id)
    })
  const mastersWatch = new MastersWatch({
    localId: environmentId,
    hosts: () => [{ id: environmentId, name: hostLabel(), up: true }, ...peers.all().map((link) => ({ id: link.id, name: link.env.name, up: link.connected, refused: link.refused, downSince: link.downSince }))],
    ask: async (hostId) => {
      if (hostId === environmentId) return localMasters()
      const link = peers.get(hostId)
      // A link that is down is no answer: the host's rows stay as last heard. Null is "it does not offer the read".
      if (!link?.connected) throw new Error('its link is down')
      if (!link.features?.includes('masters')) return null
      return link.request<MasterBriefs>('batch.masters', {})
    },
    onLocal: (listener) => {
      const offs = [
        registry.onMeta((session) => listener({ push: 'session', session })),
        // A model-test attempt's notes reach no peer or window (modelTests/fence.ts).
        registry.notes.onChange((sessionId, doc) => { if (!isTrial(sessionId)) listener({ push: 'notes', sessionId, doc }) }),
        batchRuns.onChange((state) => listener({ push: 'batch', state })),
        etas.onFinish((masterId, eta) => listener({ push: 'master-eta', masterId, eta })),
        registry.onRemoved((sessionIds) => listener({ push: 'session-removed', sessionIds })),
        // A master's line read only once the reader came back (G R4-S2): as a peer hears it (G R5-S1).
        boardDigests.onLineRead((read) => listener({ push: 'master-line', ...read }))
      ]
      return () => offs.forEach((off) => off())
    },
    log: (line) => console.log(`[masters] ${line}`)
  })
  mastersWatchRef = mastersWatch
  peers.onRemoved(() => mastersWatch.hostsMoved())
  // A settled master whose status has stood past STATUS_FRESH_MS while its batch has news it has not read is woken
  // for a fresh one (statusWake.ts); any other master whose status is older than its batch's last move hears so
  // once, at its next wake.
  const statusWake = new StatusWake({
    openMasters: () => batchRuns.openMasters(),
    meta: (id) => registry.get(id),
    // From the master's status facts, never its rows: undefined while they are not whole and the reader is down.
    statusAt: (id) => boardDigests.postedAt(id),
    lastTurnAt: (id) => registry.lastActivityAt(id),
    unreadNews: (id) => batchTimeline.unreadNews(id) || registry.holdsNotice(id, (line) => line.startsWith('<eta-moved>')),
    wake: (id, text, drop) => registry.wakeSettled(id, text, drop)
  })
  const staleStatusTimer = setInterval(() => {
    void (async () => {
      const woken = new Set(await statusWake.check())
      const stale = await boardDigests.tellStale(batchRuns.openMasters())
      // A master already holding the quiet-replies line (sessions.ts) hears one line about its status, not two.
      for (const id of stale) if (!woken.has(id) && !registry.holdsNotice(id, (t) => t === STATUS_QUIET_LINE)) registry.whisper(id, STATUS_STALE_LINE)
    })().catch((err: unknown) => console.warn('[status] the stale watch failed', err))
  }, STALL_CHECK_MS)
  staleStatusTimer.unref?.()
  // Work in progress kept on the box (remote/wipRefs.ts): each settle of a batch thread on a branch of its own sends
  // its tree as it stands to refs/docket/wip/<thread> in the box's mirror of the project; the box writes its own.
  const wipMirror = isHomeBox()
    ? new WipMirror({
        root: join(options.dataDir ?? dirname(dbPath), 'wip'),
        checkoutOf: (key) => registry.listProjects().find((p) => p.linkId === key || p.id === key)?.cwd ?? null,
        log: (line) => console.log(`[wip] ${line}`)
      })
    : null
  const wipRefs = new WipRefs({
    environmentId,
    box: () => {
      if (wipMirror) return { local: true, request: (p) => wipMirror.handle(p) }
      // A full key's link to the box, or the link one of his own computers (a worker among them) was set up with.
      const link = peers.all().find((l) => l.connected && l.build?.platform === 'linux' && !l.build.worker && l.env.caps.includes('admin') && !l.env.caps.includes('device')) ??
        peers.all().find((l) => l.connected && !!given?.isOwn() && given.isBox(l.id))
      return link ? { request: (p) => link.request('wip.put', p, { timeoutMs: 120_000 }) } : null
    },
    // The box knows a project by its link id; its own by either.
    projectOf: (m) => {
      const p = m.projectId ? registry.getProject(m.projectId) : undefined
      return p ? (p.linkId ?? (wipMirror ? p.id : null)) : null
    },
    get: (id) => registry.get(id),
    folderOf: (m) => keptFolder(moveWork(m)),
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    settingsWithPrefix: (prefix) => store.settingsWithPrefix(prefix),
    notesOf: (id) => registry.notes.textFor(id),
    isRetired: (id) => isRetired((key) => store.getSetting(key), id),
    // The box says the thread was started again elsewhere: it stops here, its unsent work saved as a patch.
    onReplaced: (id, replaced) =>
      void retire(
        {
          get: (x) => registry.get(x),
          folderOf: (m) => keptFolder(moveWork(m)),
          stop: (x) => registry.interrupt(x),
          append: (x, event) => registry.append(x, event),
          notesPath: (x) => registry.notes.pathOf(x),
          fallbackDir: join(options.dataDir ?? dirname(dbPath), 'start-again'),
          lastSent: (x) => wipRefs.lastSent(x),
          getSetting: (key) => store.getSetting(key),
          setSetting: (key, value) => store.setSetting(key, value),
          hostName: hostNameOf,
          log: (line) => console.log(`[start-again] ${line}`)
        },
        id,
        replaced
      ),
    log: (line) => console.log(`[wip] ${line}`)
  })
  const wipFromDeps = (): StartFromWipDeps => ({ environmentId, box: () => (wipMirror ? null : wipRefs.boxNow()), mirror: wipMirror })
  registry.onMeta((m) => wipRefs.onMeta(m))
  wipLinked = () => void wipRefs.flush().then(() => wipRefs.checkReplaced())
  const startAgain = new StartAgain({
    environmentId,
    floorHeld: (provider, model, asked) => registry.floorHeld(provider, model, asked),
    box: () => wipRefs.boxNow(),
    hosts: () => hostsTable.answer(),
    crossHost: crossHostAgents,
    projectKeyOf: (m) => {
      const p = m.projectId ? registry.getProject(m.projectId) : undefined
      return p ? (p.linkId ?? (wipMirror ? p.id : null)) : null
    },
    projectCwdOf: (m) => (m.projectId ? registry.getProject(m.projectId)?.cwd : null) ?? m.cwd,
    getSetting: (key) => store.getSetting(key),
    said: (masterId, id, limit) => store.threadSaid(masterId, id, limit),
    settled: (masterId, id) => batchRuns.settledMember(masterId, id),
    startHere: async (master, { args, wip, childId }) => {
      const project = args.projectId ? registry.getProject(args.projectId) : undefined
      if (!project) throw new Error('this host has no copy of the project')
      const from = await startFromWip(wipFromDeps(), wip, project.cwd)
      // The master's grant as it stands now: a thread it starts never gets more.
      const live = registry.get(master.id) ?? master
      const thread = await registry.startWith(
        {
          id: childId,
          provider: args.provider,
          model: args.model,
          reasoning: args.reasoning,
          permission: live.permission,
          projectId: project.id,
          threadType: args.threadType,
          title: args.title,
          parentId: null,
          startedBy: master.id,
          masterId: master.id
        },
        args.firstMessage,
        { by: { kind: 'thread', sessionId: master.id }, cwd: from.cwd }
      )
      if (from.notes?.trim()) registry.notes.write(thread.id, from.notes, Date.now(), 'file')
      return { threadId: thread.id }
    },
    tell: (master, text) => registry.append(master.id, { type: 'notice', kind: 'batch', message: text }),
    log: (line) => console.log(`[start-again] ${line}`)
  })
  setStartAgain(startAgain)
  // The mover (loadMover.ts): a batch thread at rest on a computer that is still tight goes to one with room. It
  // runs on the batch's own minute watch, and soon after a batch thread comes to rest or this computer's load moves.
  const loadMover = new LoadMover({
    environmentId,
    on: () => balanceOn(registry.getHostSettings()),
    fleet: () => crossHostAgents.fleet(),
    arrived: (host) => crossHostAgents.tookOne(host),
    reachable: (host) => hostLinks.refusal(host) === null,
    serves: (host, threadId, masterId) => {
      const thread = registry.get(threadId) ?? crossHostAgents.recordOf(masterId, decodeAgentId(threadId)?.sessionId ?? threadId)
      const info = thread?.model ? (host === environmentId ? hostCatalogView('', undefined) as CatalogView : farCatalogView(host))?.info(thread.provider as ProviderId, thread.model) : undefined
      return !!info && (!thread?.reasoning || !info.reasoning.length || info.reasoning.some((r) => r === thread.reasoning))
    },
    masters: () => registry.list().filter((s) => s.isMaster && !s.parentId && !s.archived && !fencedSession(s) && !protectedBatchThread(s)),
    members: (masterId) =>
      batchRuns.members(masterId).map((m) => ({
        id: m.id,
        sessionId: m.sessionId,
        environmentId: m.environmentId,
        title: m.title,
        status: m.status,
        // Idle is not rest while a helper works under it, its landing runs or is held, or its start is still out.
        // Nor while a review of it is open (its seats run beside it on this computer and report to it here).
        busy: m.local
          ? (m.local.background?.agents.length ?? 0) > 0 || !!m.local.landing || engineReviewing(m.local.id) || batchRuns.settledMember(masterId, m.id) ||
            // Whatever the registry itself would refuse a move for: a command still running under it, an approval or
            // a message waiting, a last turn still settling.
            registry.moveBlocker(m.local.id) !== null
          : !!m.remote?.pending || !!m.remote?.placing || batchRuns.settledMember(masterId, m.id),
        // Its own project's link: a target must hold that project, which is not always its master's.
        project: m.local ? (m.local.projectId ? (registry.getProject(m.local.projectId)?.linkId ?? null) : null) : crossHostAgents.movableProject(m.id),
        carries: !m.local || 'folder' in loadFolder(moveWork(m.local))
      })),
    movable: (id) => crossHostAgents.movable(id),
    markMovable: (id, project) => crossHostAgents.markMovable(id, project),
    move: (masterId, id, to, why) => batchRuns.moveForLoad(masterId, id, to, why),
    note: (masterId, id, why) => crossHostAgents.notePlaced(masterId, id, why),
    tell: (masterId, line) => registry.whisper(masterId, line),
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    log: (line) => console.log(`[load-mover] ${line}`)
  })
  setLoadMover(loadMover)
  registry.onMeta((m) => {
    if (m.masterId && !m.parentId && m.status === 'idle') loadMover.soon()
  })
  hostFacts.onChange(() => loadMover.soon())
  // An archived thread's branch claims go (fleet/claims.ts), once.
  const claimsFreed = new Set<string>()
  registry.onMeta((m) => {
    if (!m.archived || claimsFreed.has(m.id)) return
    claimsFreed.add(m.id)
    void branchClaims.freed(m.id)
  })
  // A thread of another host's batch lands by asking that host (remote/crossHostThreads.ts); a local one by the engine here.
  setMergeReviews(
    new MergeReviews({
      registry,
      store,
      onLanded: (l) => {
        // The turn it landed in, noted on the host that runs it, before anyone counts what it owes next.
        etasNow()?.landed(l.session.id, l.askedAt)
        // The asks this thread has are landed (askList.ts); a thread that recorded none writes nothing.
        askLanded(askBook, { host: environmentId, sessionId: l.session.id, title: l.session.title })
        // Kept on this host before it is reported: a report lost on the way is read back by its owner (thread.list).
        crossHostThreads.keepLanded(l.session, l)
        if (!crossHostThreads.landingDone(l.session, l)) batchRuns.landed(l)
        // Landed: its work in progress on the box goes.
        void wipRefs.drop(l.session.id)
        // And so do its branch claims.
        void branchClaims.freed(l.session.id)
      },
      hold: async (s, l, signal) => {
        const held = crossHostThreads.batchOwnerOf(s) ? await crossHostThreads.landingHold(s, l, signal) : batchRuns.hold(s, l)
        if (held) recordJob(db, jobs => jobs.held(s.id, Date.now(), s))
        return held
      },
      // The batch counted the child as still landing (`landing` above): it looks again now.
      onFlightEnd: (s, end) => {
        // Refused, its last word: the expected times may ask the thread for its minutes again.
        if (end?.refused) etasNow()?.refused(s.id, { gate: end.gate, askedAt: end.askedAt })
        if (s.masterId && !s.parentId) batchRuns.schedule(s.masterId)
      },
      // A marked thread lands only while its code workspace is linked to the job that started it.
      linked: (s) => crossHostThreads.landingLink(s),
      // A landing its batch may hold for its end shares no check with others (mergeReview.ts `landStack`).
      mayHold: (s) => !!crossHostThreads.batchOwnerOf(s) || batchRuns.wouldHold(s),
      // landingHold pushes a batch thread's branch to origin before it asks the master's host.
      pushesFirst: (s) => !!crossHostThreads.batchOwnerOf(s),
      // The gate's checkout of each repo and each review's: this instance's own.
      treesRoot: treesRootOf(options.dataDir ?? dirname(dbPath))
    })
  )
  // The reviews this host keeps and the engine that runs them (docs/agents/reviews.md).
  // `reviews.list` from what the host holds: one read shared by every window between two changes (reviews/listCache.ts).
  const reviewsLists: ReviewsLists = new ReviewsLists({
    read: (params) => joinRounds(reviewsDeps, reviewsEngine.list(params), params),
    // A review read from the recorded rounds moves with a round, a master's read or a thread's status.
    // A thread deleted or moved away takes its rows with it by plain SQL and sends no meta: `onRemoved` says so.
    listen: (moved, tell) =>
      watchReviews(
        db,
        {
          onMeta: (listener) => registry.onMeta(listener),
          onNotes: (listener) => registry.notes.onChange((id) => listener(!!registry.rowOf(id)?.archived)),
          onRemoved: (listener) => registry.onRemoved(listener)
        },
        tell,
        1_000,
        moved
      )
  })
  const reviewStore = tellingWrites(createReviewStore(db), () => reviewsLists.wrote())
  // While the engine reviews a thread, the forecast's guesser stands down for it (eta/rounds.ts, reviews/seats.ts).
  setOpenReviewCheck((id) => reviewStore.openFor(id) !== null)
  // Each master's run record (.tcrun), written by the host from what it holds: at most once a minute while its batch
  // runs and once at its end (docs/agents/resources.md "The run record"). No thread writes it.
  let runRecords: Promise<import('./work/resources/runRecord').RunRecords> | undefined
  const runsOf = () =>
    (runRecords ??= Promise.all([resourceHost(), import('./work/resources/runRecord'), import('./work/resources/runFacts')]).then(([host, { RunRecords }, { wholeTimeline, runFence }]) => {
      // Whose words stay out of a master's record, from the stored rows and the far threads' records (runFacts.ts `runFence`).
      const fenced = runFence({ far: (masterId, id) => crossHostAgents.fenceOf(masterId, id), row: (id) => registry.rowOf(id) })
      return new RunRecords(host.store, {
        sessions: () => new Map(registry.listRaw({ archived: undefined }).map((s) => [s.id, s])),
        zone: () => hisZone(store, () => workDeskZone(db)),
        sources: {
          batch: (m) => {
            try {
              return batchRuns.get(m)
            } catch {
              return null
            }
          },
          master: (m) => {
            const s = registry.rowOf(m)
            return s ? { title: s.title, createdAt: s.createdAt } : null
          },
          timeline: (m) => {
            const { lines } = batchTimeline.reader(m)
            return wholeTimeline((before) => lines(before, 200))
          },
          planned: (m) => etas.plannedOf(m),
          reviews: (m) => reviewStore.list({ scope: 'master', id: m, limit: 500 }, { findings: false }),
          finish: (m) => etas.finishShown(m)?.at ?? null,
          subs: (m) => registry.listRaw({ archived: undefined }).flatMap((s) => (s.isMaster && s.masterId === m ? [{ masterId: s.id, title: s.title }] : [])),
          fenced,
          named: (masterId, id) => mayName(masterId, id.startsWith(`${environmentId}:`) ? id.slice(environmentId.length + 1) : id)
        }
      })
    }))
  batchRuns.onChange((state) =>
    void runsOf().then(
      (runs) => runs.changed(state.masterId, state.finishedAt != null),
      (err) => {
        // Said once a failed start, and the next push tries again.
        if (runRecords) console.warn('[resources] Run records could not start:', err)
        runRecords = undefined
      }
    )
  )
  // A seat a proof forces limited: an isolated instance alone, and only when the proof says so.
  const forcedLimited = process.env.TEMP_CODE_USER_DATA && process.env.TEMP_CODE_REVIEW_PROOF === '1' ? forcedLimitedFrom(process.env.TEMP_CODE_REVIEW_FORCE_LIMITED) : undefined
  const accountOf = (p: string): AccountProvider | null => ((ACCOUNT_PROVIDERS as string[]).includes(p) ? (p as AccountProvider) : null)
  const reviewsEngine = new Reviews({
    store: reviewStore,
    registry,
    sameJob: (a, b) => sameJob(scopeFactsOf(registry), a, b),
    git: {
      branchOf, defaultBranchOf, worktreeOf, buildMergeBundle, treesDirOf, treeAt, dropTree,
      // A seat has no shell: what git would show it waits in its checkout.
      material: async (repo, dir, bundle) => writeMaterial(dir, { ...(await materialOf(repo, bundle.base, bundle.head)), commits: bundle.commits })
    },
    treesRoot: treesRootOf(options.dataDir ?? dirname(dbPath)),
    canRun: (thread) => ({
      offered: (p) => offeredProviders().includes(p),
      installedNotSignedIn: (p) => p === 'antigravity' && antigravityHost().installed && !antigravityHost().signedIn,
      runs: (p, m) => !!modelInfo(p, m),
      approved: (p, m) => (thread ? modelApproved(rulesFor(thread), p, m, 'thread') : false),
      room: (p, m) => {
        const a = accountOf(p)
        return a ? accounts.roomElsewhere(a, m, null) : null
      },
      opensAt: (p, m) => {
        const a = accountOf(p)
        return a ? accounts.opensAt(a, m) : null
      },
      now: (p, m) => modelNow(accounts.snapshot(), p, m),
      ...(forcedLimited ? { forcedLimited } : {})
    }),
    changed: (p) => {
      // Each kept round feeds the forecast as a recorded one does (reviews/toRounds.ts).
      for (const id of p.ids) {
        const review = reviewStore.get(id)
        const meta = review && registry.get(review.sessionId)
        if (review && meta) recordRound(db, (rounds) => recordKept(rounds, meta, review))
      }
      reviewsLists.changed(p)
      // A review's round moves its batch's record too, on the record's own minute.
      const masterId = p.masterId
      if (masterId && runRecords) void runRecords.then((runs) => runs.touched(masterId), () => {})
    },
    // His kinds of review (shared/reviewBook.ts): every kind as it runs, and the kind a thread's review takes when it
    // names none, by its batch's rules, its project's and workspace's tables (by linkId), then everywhere's.
    ...bookForEngine(
      () => registry.getReviewBook(),
      (thread: SessionMeta) => {
        const project = thread.projectId ? registry.getProject(thread.projectId) : null
        const workspaceId = project?.workspaceId ?? thread.workspaceId ?? null
        const master = registry.masterRules.masterOf(thread)
        return {
          project: project?.linkId ?? null,
          workspace: workspaceId ? (registry.listWorkspaces().find((w) => w.id === workspaceId)?.linkId ?? null) : null,
          batch: master ? (registry.masterRules.effectiveOf(master).review.recipe ?? null) : null,
          rule: master ? registry.masterRules.ownReviewOf(master) : null
        }
      }
    )
  })
  setReviews(reviewsEngine)
  reviewsEngine.boot()
  // A seat's end is the engine's to read: its parent thread is never woken by it.
  suppressSettleReports((child) => reviewsEngine.isSeat(child.id))
  // A thread that ends here (archived, deleted, moved away) takes its interactive jobs on the Mac with it.
  registry.onRemoved((ids) => macTools.threadsEnded(ids))
  registry.onMeta((m) => {
    if (m.archived) macTools.threadsEnded([m.id])
    memorySync.onSessionMeta(m)
    // Pause and resume follow the status: into paused cancels the tree's Mac work, out of it releases or refuses what waited.
    macTools.pause.onStatus(m.id, m.status)
  })
  peers.refresh()
  const syncTimer = setInterval(() => void accountSync.syncAll(), 15 * 60_000)
  syncTimer.unref()
  const m3a = { store, registry, notes: new Notes(db), logos: new ProjectLogos(options.dataDir ?? dirname(dbPath)), accounts, accountSync }
  // Every snapshot that changes what a thread could be routed to re-picks the
  // open threads' accounts (an empty one would pick nothing): the first
  // covers boot. A usage or headroom number moving is not such a change.
  accounts.onPickable((snapshot, changed) => {
    if (Object.values(snapshot.providers).some((p) => p.profiles.length > 0)) registry.refreshAccounts(changed)
  })
  accounts.start()
  const observed = observeHooks({ logDir: join(options.dataDir ?? dirname(dbPath), 'logs'), onObserved: () => accounts.nudge(), headroom })
  // Every answer moves the headroom picture; the rows follow at most every
  // 5 s (a pick reads the store live, so routing never waits for this).
  let headroomRows: NodeJS.Timeout | null = null
  const headroomChanged = (): void => {
    if (headroomRows) return
    headroomRows = setTimeout(() => {
      headroomRows = null
      accounts.nudge()
    }, 5_000)
    headroomRows.unref()
  }
  /** When each account last answered 429 (failureKind.ts `providerRefused`). */
  const refusedAt = new Map<string, number>()
  const gateway = await startGateway({
    claimShim: options.claimShim ?? false,
    dataDir: options.dataDir ?? dirname(dbPath),
    spawnChild: options.spawnGatewayChild,
    preconnect: options.preconnect,
    outMarks: () => accounts.outMarks(),
    heldThreads: () => accounts.heldThreads(),
    hooks: {
      ...observed,
      onNetwork: (info) => {
        observed.onNetwork?.(info)
        const record = networkRefusalOf(info)
        if (!record) return
        registry.noteRefusal(record.thread, record.refusal)
        const cut = unansweredFor(record.refusal)
        if (cut) registry.noAnswer(record.thread, cut)
      },
      onResponse: (info) => {
        observed.onResponse?.(info)
        // The answering account's service: the scope's (`s=meta`), else the lane's.
        const serviceId = (info as { serviceId?: 'meta' | null }).serviceId ?? (isRoutedProvider(info.service) ? SERVICE_OF[info.service] : null)
        if (info.account && serviceId) headroomChanged()
        if (info.status === 429 && info.account && serviceId) refusedAt.set(refusalKey(serviceId, info.account), Date.now())
        if (info.status < 400 && info.account && serviceId) {
          accounts.markAnswered(serviceId, info.account)
          // The account serves the model it just answered for: where a thread another account was refused may go.
          accounts.noteServed(serviceId, info.account, info.model, true)
        }
      },
      pickNext: (info) => {
        // Entitlement is not quota (a Codex 400 that refuses the account the model): no limit is noted and nothing
        // charged. The thread's failure reads the refusal, and it moves only to an account known to serve the model.
        if (info.entitlement) {
          if (info.thread) registry.noteRefusal(info.thread, { status: 400, code: info.entitlement, account: info.account })
          return Promise.resolve(accounts.pickServing(info))
        }
        // Noted only on the provider's own 429: core asks here before it sends too, from its cached report.
        if (info.thread && providerRefused(refusedAt, info.serviceId, info.account, Date.now()))
          registry.noteRefusal(info.thread, { status: 429, code: null, account: info.account, limit: { window: info.limit.window } })
        return accounts.pickNext(info)
      },
      // A request out at the provider: the thread's row says so past 15 s (sessions.ts providerRequest).
      onRequestStart: (info) => {
        if (info.thread) registry.providerRequest(info.thread, info.id, info.ts)
      },
      onRequestEnd: (info) => {
        if (info.thread) registry.providerRequest(info.thread, info.id, null)
      },
      onSendTiming: (info) => registry.stampGatewaySend(info),
      onModelCall: (call) => modelCalls.write(call),
      // A dead sign-in answers 401 for good and core only fails over on 429:
      // the account leaves routing until it answers again, the request
      // replays under the best account with room, and with none left the
      // thread gets one row naming the account instead of codex's wording.
      substitute: (info) => accounts.substitute(info.serviceId, info.account, info.model, info.thread),
      onUnauthorized: (info) => {
        registry.noteRefusal(info.thread, { status: 401, code: refusalCodeOf(info.body), account: info.account })
        if (accounts.markOut(info.serviceId, info.account)) console.log(`[gateway] ${info.service}: ${info.account} answered 401; out of routing until it answers again`)
        const next = accounts.substitute(info.serviceId, info.account, info.model, info.thread)
        // The thread's own account, when it is the dead one: a substitute
        // dying later adds nothing the user can act on beyond that.
        const provider = PROVIDER_OF[info.serviceId]
        if (!next) registry.signInNeeded(info.thread, provider && accounts.outFor(provider).includes(info.own) ? info.own : info.account)
        return next
      },
      // Unscoped (terminal) traffic moved the global pin: the footer follows.
      onFailedOver: (info) => {
        console.log(`[gateway] ${info.service}: ${info.from} hit a limit, the pin moved to ${info.to}`)
        accounts.nudge()
      },
      // A scoped request answered under an account: the thread's row follows when it names another.
      onRouted: (info) => {
        registry.providerAnswered(info.thread)
        if (registry.setAccount(info.thread, info.account)) console.log(`[gateway] ${info.service} ${info.thread}: now on ${info.account}`)
      }
    }
  })
  // The gateway's own process reads the accounts from a copy main pushes. It reads
  // only what a pick reads (the profiles, the pin, the accounts out, the full
  // windows), so it follows the pickable set, not every usage number.
  accounts.onPickable(() => gateway.accountsChanged())
  // A host resume's hold reaches the gateway's own process before the turn it holds sends anything.
  accounts.onHeld(() => gateway.holdsChanged())
  const linear = new Linear(options.dataDir ?? dirname(dbPath))
  // Reads SQLite until the open inbox view asks it to refresh; no timer here.
  const githubInbox = new GithubInbox(store, registry)
  await registry.masterArchive.repair()
  registry.resetStaleStatuses()
  registry.startIdleSweep()
  registry.startLivenessSweep()
  // A steer the old process held unread (its harness's input) is said not delivered.
  registry.settleSteersAtBoot()
  // The running cap (admission.ts): sized from memory unless pinned; the
  // scheduler holds every start past it.
  const slotsTick = hostSlotWatch()
  const admission = new Admission({
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    pids: () => registry.harnessPids(),
    harnesses: () => registry.harnesses(),
    counts: () => registry.scheduler.counts(),
    onRead: () => {
      hostFacts.tick()
      updateIdle?.tick()
      void slotsTick?.()
    },
    // The cap moved, or memory fell under the floor or came back: the scheduler admits more, fewer or none, and
    // every forecast that counts on a slot here is looked at again.
    onChange: () => {
      registry.scheduler.schedule()
      etasNow()?.waitsChanged()
    }
  })
  registry.admission = admission
  // Model tests (docs/agents/model-tests.md): the runner on this host, and what an attempt's fence reads.
  const testsDataDir = options.dataDir ?? dirname(dbPath)
  // Bubblewrap is found once the codex binary is resolved; until then no attempt starts (wallRefusal).
  configureTrials({
    empty: emptyConfigOf(scratchRootOf(testsDataDir)),
    addons: (attemptId) => {
      const attempt = testStore.attempt(attemptId)
      // A run made here for another computer keeps its task on the run (`guestTask`).
      return attempt ? ((testStore.run(attempt.runId)?.guestTask ?? testStore.task(attempt.taskId))?.addons ?? []) : []
    },
    // Not looked for yet: a fenced attempt waits for the answer (`wallPending`), it is not refused.
    wall: trialWallHost(testStore, { bwrap: null, dataDir: testsDataDir, pending: true })
  })
  void resolveBinary('codex').then(
    (codex) => configureTrials({ wall: trialWallHost(testStore, { bwrap: findBwrap(codex), dataDir: testsDataDir }) }),
    // No codex to ship one: bubblewrap on PATH, or none.
    () => configureTrials({ wall: trialWallHost(testStore, { bwrap: findBwrap(null), dataDir: testsDataDir }) })
  )
  // What this computer does for an attempt another asked it to run (thread.trial): its own runner's guest run.
  trialsServe.current = async (from, args) => {
    if (args.op === 'start') {
      const { op: _op, ...ask } = args
      testRunner.guestStart(ask, from)
      return { ok: true }
    }
    if (args.op === 'get') return { attempt: testRunner.guestGet(args.attemptId, from) }
    if (args.op === 'piece') return { piece: await testRunner.guestPiece(args.attemptId, args.of, args.index, args.from, from) }
    if (args.op === 'stop') await testRunner.guestStop(args.attemptId, from)
    else await testRunner.guestRemove(args.attemptId, from)
    return { ok: true }
  }
  const testPushes = new Set<(push: ModelTestsPush) => void>()
  const testsHere = (): { id: string; name: string } => ({ id: environmentId, name: hostLabel() })
  /** This computer's project for the workspace a test names by its synced key (`code:<linkId>`), or null. */
  const testProjectOf = (task: TestTask) => {
    const key = task.workspace
    const workspace = key?.startsWith('code:') ? store.listWorkspaces().find((w) => key === `code:${w.linkId}`) : undefined
    // The workspace's own checkout in use (modelTests/place.ts `projectFor`): never an archived project, and its main
    // checkout before a worktree project.
    return workspace ? projectFor(workspace, store.listProjects(), task.start.kind === 'repo' ? task.start.repo : null) : null
  }
  /** The agent apps the Doctor looks for (drivers/binaries.ts `doctorVersions`): one it did not find is not set up here. */
  const DOCTOR_APPS: ReadonlySet<string> = new Set(['claude', 'codex', 'muse', 'antigravity', 'cursor'])
  // Why this computer cannot run a seat's model: the catalog does not offer it here, or its app was looked for and not found.
  const testRunsHere = (seat: Seat): string | null => {
    const label = CATALOG[seat.provider]?.label ?? seat.provider
    // A model only another computer's catalog knows has no name here: said by its provider alone, never by its id.
    if (!modelInfo(seat.provider, seat.model)) return seatName(seat) === seat.model ? `${label} does not offer that model on ${hostLabel()}` : `${seatName(seat)} does not run on ${hostLabel()}: ${label} does not offer it here`
    const apps = doctorVersions()
    if (DOCTOR_APPS.has(seat.provider) && Object.keys(apps).length && apps[seat.provider] === undefined) return `${label} is not set up on ${hostLabel()}`
    return null
  }
  // The asking side of an attempt on another computer (thread.trial, remote/crossHostThreads.ts).
  const trialCaller = (): CrossHostCaller => ({ environmentId, sessionId: 'model-tests', title: 'Model tests', permission: 'safe' })
  const trialAsk = <T,>(host: string, args: TrialArgs): Promise<T> => hostLinks.call<T>(host, 'thread.trial', { caller: trialCaller(), args }, CROSS_HOST_CALL_MS)
  const trialFar: FarRuns = {
    start: async (host, ask) => void (await trialAsk(host, { op: 'start', ...ask })),
    get: async (host, attemptId) => (await trialAsk<{ attempt: FarAttempt | null }>(host, { op: 'get', attemptId })).attempt,
    piece: async (host, attemptId, of, index, from) => (await trialAsk<{ piece: Piece | null }>(host, { op: 'piece', attemptId, of, index, from })).piece,
    stop: async (host, attemptId) => void (await trialAsk(host, { op: 'stop', attemptId })),
    remove: async (host, attemptId) => void (await trialAsk(host, { op: 'remove', attemptId }))
  }
  const testRoom = (seat: Seat): SeatRoom => seatRoomOf(accounts.snapshot(), seat, (provider, model) => accounts.opensAt(provider, model))
  const testRunner = new Runner({
    store: testStore,
    registry: registry as unknown as RunnerRegistry,
    dataDir: testsDataDir,
    rows: (id) => store.readRows(id, { afterSeq: 0, limit: 500_000, read: 'model-test' }),
    queue: () => ({ realQueued: registry.realQueued(), freeSlots: admission.cap() - registry.scheduler.counts().running, memoryLow: admission.memoryLow() }),
    room: testRoom,
    houseRules: (key) => {
      if (!key?.startsWith('code:')) return null
      const workspace = store.listWorkspaces().find((w) => key === `code:${w.linkId}` || key.endsWith(`:${w.id}`))
      if (!workspace) return null
      const project = store.listProjects().find((p) => p.workspaceId === workspace.id) ?? null
      const template = effectivePreamble(project, workspace)
      return template ? substitutePreamble(template, { worktree: 'model-test', project: project?.name ?? workspace.name, host: hostname() }) : null
    },
    hostEnv: () => harnessEnv(),
    getSetting: (key) => store.getSetting(key),
    push: (runId) => {
      for (const fn of testPushes) fn({ push: 'tests.run', runId })
    },
    log: (line) => console.log(line),
    here: testsHere,
    runsHere: testRunsHere,
    // Where each attempt runs (modelTests/place.ts): here when this computer runs its model, else another of his.
    place: (seat, need) =>
      placeAttempt(
        seat,
        { fenced: need.fenced, project: need.task.start.kind === 'repo' ? (testProjectOf(need.task)?.linkId ?? null) : null },
        // `via`: a socket it registered or a link this host holds. A computer reached only through the box is not asked
        // (thread.trial is not carried), nor one whose Docket does not say it serves the call (an older one).
        { here: testsHere(), runsHere: testRunsHere, wallHere: wallRefusal, wallPending, hosts: () => hostsTable.answer(), reaches: (host) => ['registered', 'link'].includes(hostLinks.via(host) ?? '') && hostLinks.offers(host, TRIAL_OFFER) }
      ),
    far: trialFar,
    // A guest's attempts and that computer's threads here share the one cap it has here.
    guestCap: (from) => crossHostThreads.capOf(from) - crossHostThreads.liveThreadsOf(from),
    repoHere: (task) => testProjectOf(task)?.cwd ?? null
  })
  testRunner.boot()
  // The queue's facts move without a thread's word (memory, a limit coming back, a real thread's end): looked at again.
  setInterval(() => testRunner.tick(), 30_000).unref()
  const testJudge = new Judge(testStore, (runId, attemptId) => testRunner.outOf(runId, attemptId))
  // A model test's previews are kept as its pages are: both are judged (modelTests/made.ts).
  setDraftKeeper(isTrial)
  const testsRpc = (): TestsRpcDeps => ({
    store: testStore,
    runner: testRunner,
    judge: testJudge,
    getSetting: (key) => store.getSetting(key),
    setSetting: (key, value) => store.setSetting(key, value),
    estimateFacts: testEstimateFacts(db, testStore, testRoom)
  })
  // The load of this computer and Docket's part of it (load/): read when a window asks, never on a timer.
  const hostLoad = hostLoadSampler({
    harness: () => new Map([...registry.liveIds()].flatMap((id) => (registry.harnessPid(id) === null ? [] : [[registry.harnessPid(id)!, id] as const]))),
    // The undecorated row: a decoration reads summaries, and a roll-up asks for many threads.
    thread: (id) => {
      const meta = registry.rowOf(id)
      return meta ? { title: meta.title, masterId: meta.masterId ?? null } : null
    },
    freeBytes: () => admission.state().memory.freeMB * 1024 * 1024
  })
  // What is running here, thing by thing (running/): the same look, kept apart per thread.
  const runningHost = {
    platform: process.platform,
    server: process.pid,
    host: () => ({ id: environmentId, name: hostLabel(), platform: process.platform }),
    sampler: hostLoad,
    thread: (id) => registry.rowOf(id),
    rootOf: (id) => registry.rootSessionOf(id),
    liveThreads: () => registry.liveIds(),
    ports: () => resources.listAll({ kind: 'port', environmentId }),
    runs: () => devRuns.running(),
    listeners: async () => (await listenerScanner.get(10_000)).listeners,
    sessions: () => computerRpc.sessions().sessions,
    tailOf: async (threadId: string, taskId: string) => (await readTaskLog(taskLogDeps, threadId, taskId, undefined)).data || null
  } satisfies Parameters<typeof runningBook>[0]
  runningRef.current = runningBook(runningHost)
  const stopRunning = runningStop(runningRef.current, runningHost)
  // Away from computer: the threads read it at spawn, and every flip reaches the running turns.
  registry.away = away
  // A thread's workspace by this host's own rows and links, read at each ask (workspaceKeys.ts): the window's rule.
  registry.awayKeyOf = storeWorkspaceKeys(store, environmentId, () => allLinks(db))
  registry.saidZone = () => saidZone(store, () => workDeskZone(db))
  const playbookSuggestions = new PlaybookSuggestions(db, registry, (workspaceId) => registry.awayKeyOf?.({ workspaceId }))
  // What Away says of each workspace here (`away.get` with `places`), and the record of one that lived here alone.
  const awayPlaces = { environmentId, workspaces: () => store.listWorkspaces(), links: () => allLinks(db) }
  // A thread another names for an ask: its own id here, or `<host>:<session>` on another computer (a batch's key).
  function askThreadOf(id: string) {
    const local = registry.get(id)
    if (local) return { host: environmentId, sessionId: local.id, title: local.title }
    const cut = id.indexOf(':')
    return cut > 0 && cut < id.length - 1 ? { host: id.slice(0, cut), sessionId: id.slice(cut + 1) } : null
  }
  // Who records an ask: the thread, its workspace by the key every computer agrees on, and its project by its link.
  const askCallerOf = (session: SessionMeta): AskCaller => {
    const project = session.projectId ? store.getProject(session.projectId) : null
    const workspaceId = project?.workspaceId ?? session.workspaceId ?? null
    const key = registry.awayKeyOf?.(session)
    const name = key === CHATS_KEY || key === WORK_CHATS_KEY ? 'Chats' : (placesOf(awayPlaces).find((p) => p.workspaceId === workspaceId)?.name ?? '')
    return {
      thread: { host: environmentId, sessionId: session.id, title: session.title },
      ...(key ? { place: { key, name, ...(project ? { project: { id: project.linkId ?? `${environmentId}:${project.id}`, name: project.name } } : {}) } } : {}),
      batch: !!session.masterId
    }
  }
  const noteAsksFor = async (session: SessionMeta, given: unknown): Promise<string> => {
    const args = readNoteAsks(given)
    if (typeof args === 'string') return args
    return noteAsks(askBook, askCallerOf(session), args, {
      threadOf: askThreadOf,
      keep: (path, kind) => keepAskPicture({ host: environmentId, roots: [session.cwd, ...attachmentDirsOf(session)], attachments: attachmentDir(session) }, path, kind)
    })
  }
  setAskTools({ note: noteAsksFor })
  registry.workspaceGoing = (workspaceId) => {
    const key = soleKeyOf(awayPlaces, workspaceId)
    return key ? () => away.forget(key) : undefined
  }
  // Each thread hears only its own workspace's switch.
  away.onChange((_snapshot, change) => {
    if (change.any) {
      registry.awayChanged(change)
      macBridge.awayChanged()
    }
  })
  // Warm processes count against memory, never the cap: none spawn under the floor.
  // TEMP_CODE_E2E_MEMORY_LOW=1 on an isolated instance holds the floor for the warm-start proof.
  const lowSeam = process.env.TEMP_CODE_E2E_MEMORY_LOW === '1' && !!process.env.TEMP_CODE_USER_DATA
  // Short of memory or crowded (over ten threads running): one shape alone stays warm.
  setWarmMemoryFloor(() => lowSeam || admission.memoryLow(), () => admission.memoryTight() || registry.liveIds().size > 10)
  // Update without a click (D2): the quiet clock on the 15 s read, Update… and Restart from another of his computers.
  const updateIdle = options.updater
    ? new UpdateIdle({
        updater: options.updater,
        activity: () => {
          const a = admission.state()
          const idle = personIdle?.getSystemIdleTime() ?? null
          const away = presence.snapshot().screen === 'locked' || presence.snapshot().power === 'asleep'
          return {
            threads: a.running + a.queued,
            bridge: macBridge.pending().length,
            computer: computer?.sessions.rows().length ?? 0,
            // Installed under it, the restart ends the script's process group: v1.0.568 lost its Windows upload so.
            publishing: hostJobs.publish.log.status.phase === 'running',
            here: idle !== null && !away && idle * 1000 < HERE_IDLE_MS,
            front: options.docketInFront?.() ?? false
          }
        },
        setting: updateIdleSetting
      })
    : null
  options.updater?.onChange(() => {
    hostFacts.docketMoved()
    convergeRef?.nudge()
  })
  // Update all (fleet/converge.ts): this computer brings itself to its want. Docket by the updater on a Mac or PC and by
  // the deploy on the box and on a worker (the same root-side trigger, scripts/worker); agent apps by K2's update. The want and the reports are the box's (its own book there).
  const fleetDeployId = (wantId: string): string => `fleet-${wantId}`
  const fleetDocket: DocketPort | null = fleetWants || isWorker()
    ? {
        target: async (wantId) => {
          const s = hostJobs.deploy.status()
          return s.id === fleetDeployId(wantId) && s.phase === 'done' && s.exit === 0 ? null : 'master'
        },
        failure: (wantId) => {
          const s = hostJobs.deploy.status()
          return s.id === fleetDeployId(wantId) && s.phase === 'done' && s.exit !== 0 ? { why: s.last ?? `The deploy ended with ${s.exit}` } : null
        },
        start: async (_when, wantId) => {
          if (!hostJobs.deploy.installed()) return 'unavailable'
          await hostJobs.deploy.deploy('master', fleetDeployId(wantId))
          return 'started'
        },
        unavailable: isWorker() ? "This worker's updater is not installed" : "The box's deploy is not installed"
      }
    : updateIdle?.state().offered
      ? {
          target: () => updateIdle.target(),
          failure: () => updateIdle.failure(),
          start: async (when) => {
            const outcome = await updateIdle.update(when)
            return outcome === 'current' || outcome === 'unavailable' ? outcome : 'started'
          }
        }
      : null
  const converge = new Converge({
    environmentId,
    store,
    boot: `${process.pid}-${bootAt}`,
    read: async () => {
      if (fleetWants) return fleetWants.list(null, environmentId)
      const home = policyHome()
      return home ? await home.request<FleetWants>('fleet.wants', {}).catch(() => null) : null
    },
    report: async (r) => {
      if (fleetWants) return fleetWants.report(environmentId, r)
      const home = policyHome()
      if (!home) throw new Error('the box is out of reach')
      await home.request('fleet.report', r)
    },
    docket: fleetDocket,
    apps: {
      row: async (id) => (await runDoctor({ updates: true }))[id] ?? { found: false },
      update: (id, when) => heldUpdates.update(id, when)
    }
  })
  convergeRef = converge
  // The box looks at its own want once it is up; a computer at each link-up to its box and on the box's word.
  if (fleetWants) setTimeout(() => void converge.kick(), 10_000).unref?.()
  // An update lets running work reach a stopping point before it restarts this host (updateDrain.ts): no new turn
  // starts, each running turn is parked at the end of its call, and a gate, a release, a landing or a publish holds
  // the restart until it ends. The updater asks through the deploy trigger's folder; one older than the ask is seen
  // coming in the deploy's log, on the box's own host alone.
  let drainBegan = 0
  const updateDrain = new UpdateDrain({
    threads: () => registry.drainThreads(),
    park: (id, jobs) => registry.parkForUpdate(id, jobs, drainBegan),
    resume: (id) => registry.resumeParked(id),
    holds: () => [
      ...batchRuns.heldSteps(),
      ...(mergeReviews()?.inFlight() ?? []).map((id) => ({ kind: 'landing' as const, ...(registry.get(id)?.title ? { of: registry.get(id)!.title } : {}) })),
      ...(hostJobs.publish.log.status.phase === 'running' ? [{ kind: 'publish' as const }] : [])
    ],
    closeAdmission: (closed) => {
      if (closed) drainBegan = Date.now()
      registry.closeTurns(closed)
    },
    times: () => drainTimes((key) => store.getSetting(key)),
    onFact: (fact, line) => {
      drainFact = fact
      hostFacts.drainMoved()
      drainDoor.state(line)
    },
    log: (line) => console.log(line)
  })
  registry.onCallEnded = (id) => updateDrain.callEnded(id)
  const ownDataDir = options.dataDir ?? dirname(dbPath)
  // His two numbers, as the computer page's rows read them: whole minutes, under box-update's own wait.
  const drainSettings = (): DrainSettings => {
    const { windowMs, ceilingMs } = drainTimes((key) => store.getSetting(key))
    return { windowMinutes: Math.round(windowMs / 60_000), ceilingMinutes: Math.round(ceilingMs / 60_000), applies: sameDir(ownDataDir, BOX_DATA_DIR) || updaterDrains() }
  }
  const drainDoor = new DrainDoor(hostJobs.deploy.dir, ownDataDir, updateDrain, { log: (line) => console.log(line) })
  drainDoor.start()
  if (sameDir(ownDataDir, BOX_DATA_DIR)) logDrain = new LogDrain(updateDrain, () => updaterDrains(), () => hostJobs.deploy.log.status.target)
  hostFacts.start()
  checkouts.start()
  admission.start()
  // Threads the last shutdown cut mid-turn come back once everything
  // listens (run() below); the renderer hears the count once per boot.
  const stampBoot = bootStamps()
  const bootResumer = new BootResumer({ store, registry, stampBoot })
  // Fold catch-up: sessions whose sidebar folds are missing or behind
  // their log (first boot after upgrade, a crash, an older build) heal in
  // the background, newest first, without blocking the first list.
  // The mirror catch-up follows it so two heavy log readers never
  // interleave.
  const foldTimer = setTimeout(() => {
    bootMark('fold-backfill start')
    sweepFolds(store, registry, {
      onProgress: (n, total) => {
        if (n % 200 === 0) bootMark('fold-backfill progress', `${n}/${total}`)
      }
    })
      .then((n) => bootMark('fold-backfill done', `${n} sessions`))
      .catch((err) => console.error('[folds] sweep failed', err))
      .then(() => backfillMirrors(registry))
      .catch((err) => console.error('[mirror] backfill failed', err))
      .then(() => runArchiveSweep())
      .then(() => etas.pruneQuietly())
  }, 2_000)
  foldTimer.unref()
  // Archived threads' logs move to the cold file in the background (the
  // first boot after the split moves every already-archived thread), and
  // idle trees get archived after the window: once after boot, then hourly.
  const coldMover = new ColdMover(store, {
    onProgress: ({ sessionId, moved, done }) => {
      if (done && moved > 0) console.log(`[cold] ${sessionId}: ${moved} rows moved`)
    }
  })
  registry.coldMover = coldMover
  let sweeping: Promise<void> | null = null
  const runArchiveSweep = (): Promise<void> =>
    (sweeping ??= (async () => {
      bootMark('cold-move start')
      await coldMover.kick()
      bootMark('cold-move done')
      // The FTS5 turn index (turnIndex.ts): every session it does not hold
      // yet, newest first, in the background; nothing on the first boot
      // after the upgrade has it, later only a moved or imported thread.
      bootMark('turn-index start')
      let indexedRows = 0
      await store.backfillTurnIndex({ onProgress: ({ rows }) => (indexedRows += rows) })
      bootMark('turn-index done', `${indexedRows} rows`)
      bootMark('archive-sweep start')
      const ids = await sweepArchive({
        store,
        list: () => registry.listRaw({ archived: undefined }),
        queueList: (id) => registry.queueList(id),
        setArchived: (id, archived) => registry.setArchived(id, archived),
        checkpoints: repoCheckpoints,
        outboxWaits: async () => {
          const ctx = await Promise.resolve(work ?? workUp).then((mounted) => mounted.ctx, () => null)
          return (await import('./work/outbox/awaited')).outboxWaits(db, ctx)
        }
      })
      bootMark('archive-sweep done', `${ids.length} archived`)
      await coldMover.kick()
      // Attachments of a thread archived 30 days ago, and directories no thread owns.
      const swept = await sweepAttachmentRoots(attachmentRoots(), (id) => sweepVerdict(store, id))
      if (swept.length) console.log(`[attachments] swept ${swept.length} directories`)
    })()
      .catch((err) => console.error('[archive] sweep failed', err))
      .finally(() => {
        sweeping = null
      }))
  void checkpoints.sweepCopies()
  const archiveTimer = setInterval(() => {
    void runArchiveSweep()
    void checkpoints.sweepCopies()
  }, 60 * 60_000)
  archiveTimer.unref()
  // Where the next boot starts its look for unread steers: once the threads this boot woke are at work, then hourly.
  const keepSteerPoint = (): void => void store.keepSteerPoint().catch((err) => console.error('[steers] no point kept', err))
  setTimeout(keepSteerPoint, STEER_POINT_AFTER_MS).unref()
  setInterval(keepSteerPoint, 60 * 60_000).unref()
  setOrchestrationRegistry(registry)
  setAppToolsRegistry(registry)
  // The add-on registry's tools (addons/): a claude thread's add-on tools live on its app server and
  // its management tools answer here; the codex and Muse bridge's app.addon* cases below share them.
  const addonToolDeps: AddonToolDeps = {
    sessions: registry,
    store: addonStore,
    host: addonHost,
    rpc: stores,
    environmentId,
    workspaceName: (id) => registry.listWorkspaces().find((w) => w.id === id)?.name ?? null,
    // A thread's sign-in opens the browser here on a Mac, else on the linked Mac (addons/signInPeer.ts).
    signIn: addonSignInRoute({ environmentId, grants: addonGrants, calls: peerCalls, macPeerOf: (id) => macTools.macPeerOf(id).macPeer, macs }),
    grants: addonGrants
  }
  const addonExposure = new AddonExposure({
    store: addonStore,
    host: addonHost,
    workspaceOf: (id) => {
      const s = registry.get(id)
      return s ? addonScopeOf(registry, s) : null
    },
    call: (addonId, tool, args, opts) => addonHost.call(addonId, tool, args, opts)
  })
  // The sign-ins Docket holds, for his own servers in Muse Code and Antigravity threads (addons/ownSignIn.ts).
  configureOwnSignIn({
    store: addonStore,
    sessions: registry,
    read: (id) => vaultGrantSource.readSync(id),
    refresh: (id) => addonGrants.refresh(id),
    reask: (id) => addonHost.reask(id),
    verdict: async (id, tool, args, sessionId) => {
      const s = registry.get(sessionId)
      return { verdict: await addonHost.ownVerdict(id, tool, args, { sessionId, work: !s || fencedSession(s) }) }
    }
  })
  // A scope gaining its first add-on or losing its last reboots its codex and Muse harnesses at their next turn (addons/scopeFlip.ts).
  const stopScopeFlips = watchScopeFlips({ store: addonStore, sessions: registry, rebootAtNextTurn: (id) => registry.rebootAtNextTurn(id) })
  setAppAddons({
    exposure: addonExposure,
    list: (caller) => appAddonList(addonToolDeps, caller, 'claude'),
    add: (caller, args) => appAddonAdd(addonToolDeps, caller, args, 'claude'),
    remove: (caller, args) => appAddonRemove(addonToolDeps, caller, args),
    signIn: (caller, args) => appAddonSignIn(addonToolDeps, caller, args, 'claude'),
    key: (caller, args) => appAddonKey(addonToolDeps, caller, args, 'claude'),
    edit: (caller, args) => appAddonEdit(addonToolDeps, caller, args),
    hasAddons: (sessionId) => {
      const s = registry.get(sessionId)
      return !!s && hasAddons(addonStore, addonScopeOf(registry, s))
    }
  })
  // The notifier is built late in boot; Work's parts read it through this once it is.
  let workNotifier: Notifier | null = null
  // Work (docs/agents/work.md): every module's tables, the switch, the context the modules share and the
  // one mount of their methods, pushes and tools. Off by default; while off nothing of it starts or lists.
  // With Work on here it mounts now, before the listener; with it off (`workAfter`) it mounts after `listening`,
  // so a window's socket never waits for Work's compile, and what asks Work before then waits for `workUp`.
  let workMounted!: (mounted: MountedWork) => void
  let workFailed!: (err: unknown) => void
  const workUp = new Promise<MountedWork>((resolve, reject) => ((workMounted = resolve), (workFailed = reject)))
  // A failed or abandoned mount fails what waits for it; nothing waiting is no unhandled rejection.
  workUp.catch(() => {})
  const mountWork = async (): Promise<void> => {
    workLoader = await workLoading
    await acrossBound
    if (closing) throw new Error('the server closed before Work mounted')
    bootMark('work-loaded')
    const started = workLoader.start({
      db,
      store,
      registry,
      environmentId,
      dataDir: options.dataDir ?? dirname(dbPath),
      revealWindow: options.revealWindow,
      // The listener's own fence, so a module that reaches a file through an id judges a remote key as the listener would.
      remoteFence: { roots: () => remoteRoots(), denied: () => [computerHistoryRoot], secret: isOwnerSecret },
      hostLive: (envId) => deviceBindings.mayRoute(envId),
      carriedHosts: () => bridgeReach.askers(),
      fetchJobRepo: async (host, linkId, projectLink) => {
        // Fetch only the linked workspace from the computer named by the job.
        const candidates = (await projectLinker.uncopied(host))?.projects.filter(p => p.workspaceLinkId === linkId && (!projectLink || projectLink === p.projectLinkId))
        const copy = candidates?.find(p => p.mode === 'local') ?? candidates?.[0]
        if (!copy?.workspaceGithubRepo) throw new Error('No linked checkout or GitHub repo is available on this computer.')
        const args = { ...copy, clone: true, asRepo: true }
        const preview = await ensureLinked(linkedCopies, { ...args, dryRun: true })
        if (preview.cwd && existsSync(preview.cwd)) {
          const there = await linkedCopies.repoAt!(preview.cwd)
          const row = registry.listWorkspaces().find(w => w.path === preview.cwd)
          if (there?.toLowerCase() !== copy.workspaceGithubRepo.toLowerCase() || row?.kind === 'work' || (row?.linkId && row.linkId !== linkId))
            throw new Error('The checkout here belongs to a different repo.')
        }
        const result = await ensureLinked(linkedCopies, args)
        if (!result.project) throw new Error(result.note ?? 'Could not fetch this repo.')
        return result.project.workspaceId
      },
      homeRoute: {
        box: !!build.headless && !givenHost.current(),
        ownHost: () => !fenced() && selfKind() !== 'given',
        unbound: key => !deviceBindings.byKey(key) && remoteAuth.getKey(key)?.revokedAt === null,
        managedSector: key => deviceBindings.byKey(key)?.managed?.sector,
        binding: id => deviceBindings.get(id),
        lostGiver: (id, key) => !peerCalls.online(id) && remoteAuth.getKey(key)?.revokedAt !== null,
        ownedPeer: id => {
          const key = peerCalls.registrantOf(id)
          if (!key || remoteAuth.getKey(key)?.revokedAt !== null) return false
          if (givers.isGiver(key)) return kindHere(id)?.kind === 'giver'
          return deviceBindings.byKey(key)?.envId === id && deviceBindings.live(id) && kindHere(id)?.kind === 'own'
        },
        holds: async (id, sector) => {
          const kind = kindHere(id)?.kind
          if (kind !== 'giver' && kind !== 'own') return
          return peerCalls.call<unknown>(id, 'work.home.holds', { args: { sector } }, 4000)
        },
        link: () => peers.all().find(l => givenHost.current() ? given?.isBox(l.id) : l.build?.headless && ownerLinkKey(l.env.caps)) ?? null,
        name: id => id === environmentId ? hostLabel() : hostNameOf(id),
        kind: (key, peer) => {
          if (peer && (peer === environmentId || peerCalls.registrantOf(peer) !== key)) return null
          if (givers.isGiver(key)) return peer ? kindHere(peer)?.kind ?? null : 'giver'
          const bound = deviceBindings.byKey(key)
          if (!bound || (peer && peer !== bound.envId) || !deviceBindings.live(bound.envId)) return null
          return deviceBindings.kindOf(bound.envId)?.kind ?? null
        }
      },
      peers,
      peerCalls,
      crossHostThreads,
      crossHostAgents,
      macBridge,
      sessionMover,
      addons: addonStore,
      addonRpc: stores,
      storeSync,
      addonHost,
      addonGrants,
      away,
      notifier: () => workNotifier,
      // One host sends the phone's digest: a headless host always, a desktop only when it has no saved headless host at all.
      // Two desktops that save each other and no headless host: the one whose id sorts first sends.
      sendsDigest: () => {
        if (isHomeBox()) return true
        const saved = listEnvironments(store)
        return !saved.some((e) => e.platform === 'linux') && saved.every((e) => environmentId < e.id)
      },
      uploads
    })
    bootMark('work-started')
    setAppWork({ tools: started.tools })
    work = started
    workMounted(started)
    // A failed Work mount has no session and leaves has.work false.
    void lifeosHost().then(({ session }) => {
      const changed = () => hostFacts.workMoved(started.settings.enabled(), session.connected())
      started.settings.onChange(changed)
      session.onChange(changed)
      changed()
    }, () => {})
  }
  if (!options.workAfter) await mountWork()
  /** Work's pushes to one socket: at once when Work is mounted, else from its mount on, unless the socket went first. */
  const onWorkPush = (send: Parameters<MountedWork['pushes']['onPush']>[0], principal: Principal): (() => void) => {
    if (work) return work.pushes.onPush(send, principal)
    let off: (() => void) | null = null
    let gone = false
    void workUp.then((mounted) => {
      if (!gone) off = mounted.pushes.onPush(send, principal)
    }, () => {})
    return () => {
      gone = true
      off?.()
    }
  }
  // A thread whose Work tools changed since its last turn is told so at its next turn's start (work/toolNotice.ts).
  registry.setToolNotice((id) => {
    const session = registry.get(id)
    return session && work ? work.tools.noticeFor(session, registry.hasCompletedTurn(id)) : null
  })
  // The first message of a thread that carries a job names the Microsoft sign-ins that need him, so the job asks once, at the start (H6).
  registry.setFirstNotice(async (id) => {
    const session = registry.get(id)
    // (a thread of a job, a job's thread in a repo, or his own plain thread there that has the job's things: `jobOf`)
    if (!session || !(carriesJob(session) || carriesAnyJob(scopeFactsOf(registry), session))) return null
    const mounted = work ?? (await workUp)
    return mounted.tools.firstNotice ? mounted.tools.firstNotice(session) : null
  })
  startClaudeTiers(store) // which claude models serve fast mode, cached from the last probe
  // The probes that start CLIs wait for `listening`: before it they ran agy, claude and codex
  // children beside db-open, the registry and the services. Every reader of their answers asks for them itself,
  // so a window that asks first only starts the same probe sooner.
  const startProbes = (): void => {
    void runDoctor() // warm the cache so the new-session modal opens ready
    void agySignIn.refresh() // whether each Google account is still signed in, for the provider's offered rule
    // the probed harnesses ask their CLIs for models; the linked hosts hear the rows
    void probeCatalogs().then(() => rulesSync.catalogChanged())
    void startCodexTiers(store) // which service tiers the codex account has, per model
    void installedCodexVersion() // hides catalog rows the installed codex cannot run
  }
  /** Codex installed or updated since boot: what the boot read of it (version, speed tiers) is read again, and the linked hosts hear the rows. */
  const codexAppeared = async (): Promise<void> => {
    forgetCodexVersion()
    await Promise.all([installedCodexVersion(), probeCodexTiers(store)])
    rulesSync.catalogChanged()
  }
  /** The Codex row with why a thread cannot reach an account here, when it cannot (codexSignIn.ts). */
  const codexRowOf = <R extends { found: boolean; error?: string }>(row: R): R => {
    const warning = codexRowWarning(row, codexSignInFile(), accounts.snapshot().providers.codex?.profiles.length ?? 0)
    return warning ? { ...row, error: warning } : row
  }

  // Background IntelliJ index warming: shortly after startup, then every
  // 10 minutes (catches HEAD moves from commits/branch switches). Both
  // are no-ops for projects that are current.
  const warmAll = (): void => {
    const projects = registry.listProjects().map((p) => ({ id: p.id, cwd: p.cwd }))
    sweepIdeaWarmState(projects.map((p) => p.id))
    void warmIdeaIndexes(projects)
  }
  const warmKickoff = setTimeout(warmAll, 15_000)
  warmKickoff.unref()
  const warmTimer = setInterval(warmAll, 10 * 60_000)
  warmTimer.unref()

  const builder = new BuildRunner()
  let remoteRestart: Promise<void> = Promise.resolve()
  const publishOwnerBrowserEndpoints = (): Promise<void> => {
    const endpoints = localBrowserEndpoints()
    const links = browserPeerLinks(true)
    return ownerBrowserEndpoints.publish(endpoints, links.length > 0, () =>
      links.flatMap(({ link }) => link ? [(async () => {
        const reply = await link('relay.browserEndpoints', { from: environmentId, args: { browserEndpoints: endpoints } }, { timeoutMs: BROWSER_ENDPOINT_ACK_MS }).catch(() => undefined)
        return !!reply && typeof reply === 'object' && 'ack' in reply && reply.ack === true
      })()] : [])
    )
  }
  const browserOriginChanged = (): void => {
    ownerBrowserEndpoints.invalidate()
    remote?.closeBrowserSockets()
    queueMicrotask(() => {
      if (remote?.port) void publishOwnerBrowserEndpoints()
    })
  }
  const offLearnedBrowserOrigin = store.onSettingSet('remote.learnedOrigin', browserOriginChanged)
  const offPublicBrowserOrigin = store.onSettingSet('remote.publicOrigin', browserOriginChanged)
  const restartRemote = (): Promise<void> => restartRemoteSteps().published
  /** The fixed port again (remote/restarts.ts): the listener, then the owner endpoints once linked hosts have them. */
  const restartRemoteSteps = (): RemoteRestart => {
    ownerBrowserEndpoints.invalidate()
    remote?.closeBrowserSockets()
    const steps = chainRestart(remoteRestart, async () => {
      ownerBrowserEndpoints.invalidate()
      await remote?.close()
      remote = null
      const port = remotePortWanted()
      if (port === null) return
      remote = await startRemoteListener({
        port,
        auth: remoteAuth,
        store,
        environmentId,
        version: build.version,
        build,
        // His desktop linking this host turns Work on here, once, where nothing was ever stored; never on a given computer.
        ownerPaired: () => {
          if (store.getSetting(WORK_SETTING_KEY) != null || givenHost.current()) return
          void workUp.then((mounted) => mounted.handle({ id: 'owner-paired', method: 'work.set', params: { enabled: true } }, LOCAL_PRINCIPAL)).catch((err) => console.warn(`[work] could not turn Work on for a linked desktop: ${err}`))
        },
        // `host` makes the socket a relayed lane to that host (remote/relay.ts).
        attach: (ws, principal, host, peerSocket, resume) => (host ? hostRelay.attachRelayed(ws, principal, host) : attach(ws, principal, undefined, peerSocket, resume)),
        relayOnline: (id) => hostRelay.online(id),
        video: videoSockets,
        videoPublish: videoPublishing,
        serverStreams,
        hosts: () => hostRelay.hosts(),
        farewell: (principal, body) => farewell.handle(principal, body),
        setup: setupPairings,
        mcp: createMcpHandler({
          auth: remoteAuth,
          registry,
          version: build.version,
          origin: () => pairingOrigin(readRemoteSettings(store), remote?.port ?? 0),
          environmentId,
          hostName: hostLabel(),
          relay: hostRelay.facadeHosts()
        }),
        // The built renderer (electron-vite build); a dev tree without it answers 503.
        ui: createUiHandler({ rendererDir: join(options.appPath ?? process.cwd(), 'out', 'renderer'), assets: options.assets }),
        browserEndpoints: () => ownerBrowserEndpoints.current
      })
    }, publishOwnerBrowserEndpoints)
    remoteRestart = steps.published
    return steps
  }
  // The phones' push registrations forward to the hub (made below), or go
  // out from here when this host holds the APNs key (remote/apns.ts); a
  // revoked key takes its registration and activities with it.
  const apns = apnsFromEnv()
  const pushRegistry = new PushRegistry(db, {
    hub: () => hub,
    apns: () => apns,
    hostId: () => process.env.TEMP_CODE_HUB_HOST_ID || environmentId,
    environmentId: () => environmentId
  })
  remoteAuth.onRevoke((keyId) => void pushRegistry.dropKey(keyId))
  const remoteContext: RemoteContext = {
    environmentId,
    auth: remoteAuth,
    store,
    push: pushRegistry,
    status: () => ({ running: remote !== null && remote.port > 0, port: remote?.port ?? 0, error: remote?.error ?? null }),
    onSettingsChanged: () => {
      // A public-origin move on the same port uses the live links to announce it.
      if (!remote?.port || remotePortWanted() !== remote.port) void restartRemote()
    },
    setup: setupPairings,
    ticketFor: (id) => given?.windowTicket(id) ?? null,
    // The socket this host already holds to that host, when it is up and its host mints tickets over it.
    peerAsk: (id) => {
      const link = peers.get(id)
      return link?.connected && link.features?.includes('remote.ticket') ? (method, params, opts) => link.request(method, params, opts) : null
    },
    logTicket: noteTicket
  }

  // One loopback listener, two WebSocket servers: an upgrade routes by wire
  // profile (wire.ts profileFor) and only the remote server negotiates
  // permessage-deflate, so the local renderer's frames stay as they were.
  // A remote listener of its own should build its WebSocketServer with
  // remoteDeflateOptions() and call attach() with its principal.
  const httpServer = createServer((_req, res) => {
    res.statusCode = 426
    res.setHeader('Upgrade', 'websocket')
    res.end()
  })
  const wssLocal = new WebSocketServer({ noServer: true })
  const wssRemote = new WebSocketServer({ noServer: true, perMessageDeflate: remoteDeflateOptions() })
  const servers = [wssLocal, wssRemote]
  let connections = 0
  setBufferedBytes(() => {
    let most = 0
    for (const wss of servers) for (const client of wss.clients) most = Math.max(most, client.bufferedAmount)
    return most
  })

  /**
   * One socket speaking the contract. The local renderer's socket arrives
   * as LOCAL_PRINCIPAL; the remote listener (remote/listener.ts) calls this
   * with the key it authenticated. Every request is gated on the
   * principal's capabilities before any handler runs.
   */
  const attach = (
    ws: WebSocket,
    principal: Principal,
    profile: WireProfile = profileFor({ principal }),
    peerEndpointSocket = false,
    resume: ResumeAsk | null = null
  ): void => {
    const connection = ++connections
    if (peerEndpointSocket) browserPeerConnections.add(connection)
    const previewConnection = { connection }
    // What the door asks of this host for a bare local socket (localCaller.ts): the operator's door, and how strong a key a revoke names.
    const localAt = {
      get operator(): boolean {
        return operatorDoor()
      },
      get doorClosed(): boolean {
        return doorNow().state === 'expired'
      },
      copy: !!options.copy,
      get worker() {
        return isWorker() ? (setupThisPc.linked() ? ('linked' as const) : ('open' as const)) : undefined
      },
      capsOf: (kind: 'key' | 'pairing', id: string): readonly string[] | undefined =>
        kind === 'key' ? remoteAuth.getKey(id)?.caps : remoteAuth.pairingCaps(id)
    }
    /** This socket is the local one and has proved nothing: neither his window nor a copy's owner, with the operator's door shut. */
    const bare = (): boolean => bareLocal(principal) && !operatorDoor()
    /** The principal a handler below the door reads: this socket's own, or, with the operator's door open, the host's (never bare). */
    const acting = (): Principal => (principal.kind === 'local' && principal.socket && operatorDoor() ? { kind: 'local', ...(principal.thread !== undefined ? { thread: principal.thread } : {}) } : principal)
    /** His own press at this computer: its window (or a copy's owner), never a thread's socket or a bare one. */
    const mine = (): boolean => pressesAsHim(principal, localAt)
    const unsubs = new Map<string, () => void>()
    /** This socket carries `sessionId`'s rows from now on (once per socket). */
    const subscribeSocket = (sessionId: string): void => {
      // Opening a thread: its shown account is the one its next send uses.
      registry.refreshAccount(sessionId)
      if (unsubs.has(sessionId)) return
      unsubs.set(
        sessionId,
        registry.subscribe(sessionId, (row) => {
          countPush('event')
          emitPush({ push: 'event', row })
        })
      )
    }
    let unsubscribeAccounts: (() => void) | null = null
    // The Mac bridge's prompts go to this Mac's own sockets only, never a key's.
    const offMacBridge = principal.kind === 'local' ? macBridge.subscribe((push) => sendFrame(push)) : null
    // Master's release number, when it changes: this host's own sockets only.
    const localSink = principal.kind === 'local' ? (push: ServerPush): void => sendFrame(push) : null
    if (localSink) localSinks.add(localSink)
    // The relay's presence push: every remote client socket (a relayed lane's are the relay's own).
    const remoteSink = principal.kind === 'remote' ? (push: ServerPush): void => sendFrame(push) : null
    if (remoteSink) remoteSinks.add(remoteSink)
    // The `hosts` push, once this socket asked `hosts.facts`.
    const hostsSink = (push: ServerPush): void => sendFrame(push)
    if (principal.kind === 'remote') deviceSockets.set(connection, { keyId: principal.keyId, send: (push) => sendFrame(push) })
    // A given computer's window: its ticket came from the main process's proved socket, so this one is proved too.
    if (principal.kind === 'remote') deviceBindings.adoptProof(connection, principal)
    /** The host-log subscriptions this socket asked for (hostJobs.ts). */
    const offHostLogs: (() => void)[] = []
    const offResources = resources.onChange((sessionId, list) => emitPush({ push: 'resources', sessionId, resources: list }))
    const onHeld = (push: MacHeldPush): void => sendFrame(push)
    heldListeners.add(onHeld)
    /** per-connection file watchers (fs.watch), keyed by projectId */
    const fsWatches = new Map<string, () => void>()
    // One line per connection the first time its unsent bytes pass the mark:
    // the client is not draining its socket, whatever the request log says.
    let backpressureLogged = false
    /** Closed: a bulk request of this socket still waiting in the lane gate is dropped. */
    let socketClosed = false
    // This socket's peer.register still waiting on its answer: a call behind it is judged once it has one (peerBound.ts).
    let registering: Promise<void> | null = null
    const dropped = new Set<string>()
    let socketBudget: SocketBudget | null = null
    // A remote window's big content answers go in parts behind every other frame, once it asks (wire.ts AnswerParts).
    const parts = new AnswerParts(
      (text, compress) => {
        if (ws.readyState !== ws.OPEN) return
        if (compress) ws.send(text)
        else ws.send(text, { compress: false })
        socketBudget?.poll()
      },
      // What the parts hold is the socket's too: past the bound, or with no ack for a minute, it closes as the budget does.
      { close: (code, reason) => ws.close(code, reason) }
    )
    ws.once('close', () => parts.dispose())
    const sendFrame = (frame: ServerFrame): void => {
      if (ws.readyState !== ws.OPEN) return
      if ('id' in frame && dropped.delete(frame.id)) {
        console.log(`[server] dropped the answer to ${frame.id} (TEMP_CODE_DROP_ANSWERS)`)
        return
      }
      // An answer may carry a thread's meta newer than the last push: the coalescer forgets what it last sent (wire.ts `unsent`).
      if ('id' in frame) coalescer.forgetSent()
      if (!socketBudget) {
        socketBudget = new SocketBudget({
          buffered: () => ws.bufferedAmount,
          focused: (id) => focus.isFocusedBy(connection, id),
          resync: () => sendFrame({ push: 'resync' }),
          close: (code, reason) => ws.close(code, reason)
        })
        ws.once('close', () => socketBudget?.dispose())
      }
      const allowed = socketBudget.filter(frame)
      // A meta the budget shed never reached the reader, though the coalescer counted it sent: it forgets, so the
      // thread's next meta goes even if it says the same.
      if (shedMeta(frame, allowed)) coalescer.forgetSent()
      if (!allowed) return
      // A file's bytes go with no deflate (wire.ts carriesBytes); every other frame as the socket was set up.
      const text = frameJson(allowed)
      const bytes = carriesBytes(allowed, text)
      if ('id' in allowed && parts.take(allowed.id, text, !bytes)) return
      // A push for a thread whose page or row body is going out in parts waits behind it (wire.ts AnswerParts).
      if ('push' in allowed && parts.holdPush(allowed, text, !bytes)) return
      if (bytes) ws.send(text, { compress: false })
      else ws.send(text)
      if ('push' in allowed) {
        if (allowed.push === 'event') registry.stampSendRow(allowed.row)
        else if (allowed.push === 'events') for (const row of allowed.rows) registry.stampSendRow(row)
      }
      socketBudget.poll()
      if (!backpressureLogged && ws.bufferedAmount > BACKPRESSURE_BYTES) {
        backpressureLogged = true
        recordBackpressure(connection, ws.bufferedAmount)
      }
    }
    // Every connection's pushes go through a coalescer (wire.ts): stored
    // event rows on a 33 ms window and metas (the newest per thread) and
    // builds on 100 ms, each sending the first of a quiet period at once;
    // partial tool calls (newest per call) and live edits on 100 ms with no
    // leading edge. A fleet once pushed 13k metas in a second, each its own
    // frame to every socket. Only the remote profile takes large bodies off;
    // the pieces' JSON is shared across sockets (frameJson). The thread this
    // socket looks at or its window shows (session.focus, `shown`) sends its
    // rows at once; every other thread's rows wait 100 ms (250 ms remote)
    // while the loop lags.
    const coalescer = new PushCoalescer(sendFrame, undefined, undefined, {
      project: profile === 'remote',
      immediate: (sessionId) => focus.pushesAtOnce(connection, sessionId),
      eventsDelay: () => eventsWindowMs(profile, currentLag().meanMs)
    })
    const emitPush = (frame: ServerPush): void => coalescer.push(frame)
    /** Project lookup that throws — fs/git methods are meaningless without one. */
    const mustProject = (projectId: string): { id: string; cwd: string } => {
      const project = registry.getProject(projectId)
      if (!project) throw new Error(`unknown project: ${projectId}`)
      return project
    }

    // Every client gets session-meta updates (cheap, drives the sidebar).
    const offMeta = registry.onMeta((session, producer) => {
      countPush('meta', producer, session.id)
      emitPush({ push: 'session', session })
    })
    // A thread's notes changed: every client follows (the panel, the rows).
    const offNotes = registry.notes.onChange((sessionId, doc) => {
      if (!isTrial(sessionId)) emitPush({ push: 'notes', sessionId, doc })
    })
    // Copies held for his press (lane N6): this computer's own windows alone.
    const offCopies = principal.kind === 'local' ? receivedCopies.onChange((held) => emitPush({ push: 'copies-held', held })) : () => undefined
    // A prototype's looks changed (a look pinned, his pick): every client follows, as with the notes.
    const offLooks = threadLooks.onChange((doc) => emitPush({ push: 'looks', sessionId: doc.sessionId, looks: doc }))
    // A sister's answer moved: only a socket that asked `sister.get` for that master hears it (docs/agents/sister.md).
    const offSister = sisters.onChange((masterId, exchange) => {
      const watch = sisterWatch.get(connection)?.get(masterId)
      if (!watch) return
      if (watch.legacyTimer) {
        clearTimeout(watch.legacyTimer)
        watch.legacyTimer = null
      }
      watch.pendingLegacy = null
      emitPush({ push: 'sister', masterId, exchange })
    })
    const offSisterDelta = sisters.onDelta((masterId, d) => {
      const watch = sisterWatch.get(connection)?.get(masterId)
      if (!watch) return
      if (watch.deltas) {
        emitPush({
          push: 'sister.delta',
          masterId,
          exchangeId: d.id,
          delta: d.delta,
          firstWordAt: d.firstWordAt,
          ...(d.offset !== undefined ? { offset: d.offset } : {}),
          ...(d.replace ? { replace: true } : {})
        })
        return
      }
      // Legacy sockets expect full exchange snapshots at the older ~120 ms cadence, with a trailing flush so no text is lost.
      const now = Date.now()
      const elapsed = now - watch.lastLegacyAt
      if (elapsed >= 120 && !watch.legacyTimer) {
        watch.lastLegacyAt = now
        watch.pendingLegacy = null
        emitPush({ push: 'sister', masterId, exchange: d.exchange })
        return
      }
      watch.pendingLegacy = d.exchange
      if (!watch.legacyTimer) {
        watch.legacyTimer = setTimeout(() => {
          watch.legacyTimer = null
          const pending = watch.pendingLegacy
          watch.pendingLegacy = null
          if (!pending || !sisterWatch.get(connection)?.has(masterId)) return
          watch.lastLegacyAt = Date.now()
          emitPush({ push: 'sister', masterId, exchange: pending })
        }, Math.max(1, 120 - elapsed))
      }
    })
    const offSisterRuns = sisters.onRuns((masterId, runs) => {
      if (sisterWatch.get(connection)?.has(masterId)) emitPush({ push: 'sister.runs', masterId, ...runs })
    })
    // Her context level, her Compact or her compacting moved: the same sockets, by the master's id.
    const offSisterMeter = sisters.onMeter((masterId, meter) => {
      if (sisterWatch.get(connection)?.has(masterId)) emitPush({ push: 'sister.meter', masterId, ...meter })
    })
    // A master's batch moved a step, or one child's digest moved: the
    // sockets watching that master's board hear the delta (boardWatch.ts);
    // a socket that never asked for a board (the phone) gets the whole state.
    // A phone that left one board for Masters still needs to refresh on
    // changes to needs. Never stream that board's console while it is away.
    const ownBoard = principal.kind === 'local' && !principal.thread && !peerEndpointSocket && hasDesktop()
    const lastNeeds = new Map<string, string>()
    // What a linked computer last heard of each batch (boardWatch.ts `withoutOutput`); its next ask starts it over.
    const lastHeard = new Map<string, string>()
    const offBatch = batchRuns.onChange((state, push) => {
      // A linked computer's main process shows no step's output (its menu bar, its Masters page): it hears a batch
      // once it has asked `batch.masters`, and then only when something beside that output moved.
      if (peerCalls.environmentOf(connection) !== null && !boardWatch.isWatching(connection, state.masterId)) {
        if (!askedMasters) return
        const quiet = withoutOutput(state)
        const key = JSON.stringify(quiet)
        if (lastHeard.get(state.masterId) === key) return
        lastHeard.set(state.masterId, key)
        return emitPush({ push: 'batch', state: quiet })
      }
      let changed = false
      if (askedMasters && boardWatch.asksBoards(connection)) {
        const key = JSON.stringify([
          state.needs, state.finishedAt, state.landedAt, state.blocked,
          state.steps.filter((s) => s.status === 'failed' && !s.resolved).map((s) => [s.id, s.endedAt ?? s.at])
        ])
        changed = lastNeeds.get(state.masterId) !== key
        lastNeeds.set(state.masterId, key)
      }
      if (boardWatch.isWatching(connection, state.masterId)) emitPush({ push: 'batch-delta', state: ownBoard ? batchRuns.desktopBoard(push) : push })
      else if (changed || !boardWatch.asksBoards(connection)) emitPush({ push: 'batch', state })
    })
    const offBoard = boardDigests.onPush((p) => {
      if (boardWatch.isWatching(connection, p.masterId)) emitPush({ push: 'board', ...p })
    })
    const offBoardStatus = boardDigests.onStatus((p) => {
      if (boardWatch.isWatching(connection, p.masterId)) emitPush({ push: 'board-status', ...p })
    })
    const offBoardEta = etas.onBatch((masterId, eta, rev) => {
      if (boardWatch.isWatching(connection, masterId)) emitPush({ push: 'board-eta', masterId, eta, ...(rev ? { rev } : {}) })
    })
    // A batch's finish moved: every socket hears it, for the briefs that follow a master with no board open.
    const offMasterEta = etas.onFinish((masterId, eta) => emitPush({ push: 'master-eta', masterId, eta }))
    // A master's run plan moved: every socket hears it (small: the rev, the state and the presses owed).
    const offRunPlan = runPlans.onPush((p) => emitPush(p))
    // A master's line read only once the reader came back: to a socket that asked for the briefs (a peer's menu bar,
    // a Masters page), whose answer may have gone out without it or still be on its way (G R5-S1).
    let askedMasters = false
    const offMasterLine = boardDigests.onLineRead((read) => {
      if (askedMasters) emitPush({ push: 'master-line', ...read })
    })
    // What he has seen of a master's account moved (another window, the phone): the sockets watching it redraw one split.
    const offBoardSeen = batchTimeline.onSeen((masterId, seen) => {
      if (boardWatch.isWatching(connection, masterId)) emitPush({ push: 'board-seen', masterId, seen })
    })
    // A managed computer is never sent a workspace preamble (projectSettingsSync.ts `withoutPreambles`).
    const workspacesFor = (): WorkspaceMeta[] => {
      const env = peerCalls.environmentOf(connection)
      const all = registry.listWorkspaces()
      return env && kindHere(env)?.kind === 'managed' ? withoutPreambles(all) : all
    }
    const offCatalog = registry.onCatalog((kind) => emitPush(kind === 'workspaces'
      ? { push: 'workspaces', workspaces: workspacesFor() }
      : { push: 'projects', projects: registry.listProjects() }))
    // A live edit goes only to the sockets watching a thread that owns it
    // (the writer or its root, livediff.ts): every edit of a fleet went to
    // every socket, each with its diff.
    const offLive = onLiveEdit((p) => {
      if (p.sessionIds.some((id) => unsubs.has(id))) emitPush(p)
    })
    // A thread's checkpoint moved (a turn settled): only the sockets watching it.
    const onCheckpoint = (sessionId: string, push: ServerPush): void => {
      if (unsubs.has(sessionId)) emitPush(push)
    }
    checkpointSinks.add(onCheckpoint)
    const offBuild = builder.onPush((p) => emitPush(p))
    const offDevRuns = devRuns.onPush((p) => emitPush(p))
    // The picture moves with every answer's usage headers: this socket hears
    // the newest one at most every 5 s (accounts.ts accountsPusher).
    const accountsPush = accountsPusher((snapshot) => emitPush({ push: 'accounts', snapshot }))
    const offAccountsChange = m3a.accounts.onChange((snapshot) => accountsPush.offer(snapshot))
    const offAccounts = (): void => {
      offAccountsChange()
      accountsPush.dispose()
    }
    const offQueue = registry.onQueue((sessionId, items) =>
      emitPush({ push: 'queue', sessionId, items })
    )
    const offRemoved = registry.onRemoved((sessionIds) => {
      for (const id of sessionIds) {
        unsubs.get(id)?.()
        unsubs.delete(id)
      }
      emitPush({ push: 'session-removed', sessionIds })
    })
    // Ahead of its session-removed: clients re-point the thread instead of closing it.
    const offMoved = registry.onMoved((id, sessionIds, to) => emitPush({ push: 'session-moved', id, sessionIds, to }))
    sendFrame({
      push: 'hello',
      environmentId,
      contract: CONTRACT_VERSION,
      // The window needs the giver's live right to open lanes to the other computers.
      caps: principal.kind === 'remote' ? givers.withGive(principal) : principalCaps(principal),
      features: [...HOST_FEATURES, ...(principal.kind === 'remote' && principal.via ? [] : [SECTOR_DIRECTORY_FEATURE])],
      name: hostLabel(),
      ...(options.machine?.said?.hardware ? { hardware: options.machine.said.hardware } : {}),
      ...(principal.kind === 'remote' ? { key: { id: principal.keyId, name: principal.name } } : {}),
      build,
      // The hosts reachable through this one (remote/relay.ts), for a remote caller.
      ...(principal.kind === 'remote' && hostRelay.hosts().length > 0 ? { hosts: hostRelay.hosts() } : {})
    })
    // The boot's resume count: already known to a late socket, announced to an open one.
    if (bootResumer.notice) sendFrame({ push: 'boot-resume', ...bootResumer.notice })
    const offBootResume = bootResumer.onDone((notice) => sendFrame({ push: 'boot-resume', ...notice }))
    let offReviewPins: (() => void) | undefined
    let reviewsWatcher: ReviewsWatcher | undefined
    let offAsks: (() => void) | undefined
    let offBoards: (() => void) | undefined
    let offPictures: (() => void) | undefined
    const watchedSets = new Set<string>()
    // Away from computer: every change of the state or the tally, to every client.
    const offAway = away.onChange((snapshot) => sendFrame({ push: 'away', ...snapshot }))
    const offAppearance = appearanceBook.onChange((appearance) => sendFrame({ push: 'appearance', appearance }))
    const layoutReader = () => layoutAccess() === 'allowed' && mayReadLayout(
      principal,
      principal.kind === 'remote' && givers.isGiver(principal.keyId),
      principal.kind === 'remote' && !!deviceBindings.provedEnv(connection) && deviceBindings.ownKey(principal.keyId)
    )
    const offLayout = layoutBook.onChange(workspaceLayout => {
      if (layoutReader()) sendFrame({ push: 'workspaceLayout', workspaceLayout, follow: layoutBook.follows() })
    })
    const offLayoutReset = layoutBook.onReset(() => {
      if (principal.kind === 'local' && principal.thread === undefined) sendFrame({ push: 'workspaceLayout.clear' })
    })
    // His rename of this computer, from any window: every client shows the new name at once.
    const offHostName = onHostLabel((name) => sendFrame({ push: 'host-name', name }))
    const onComputers = (): void => sendFrame({ push: 'device-acked', envId: '' })
    if (principal.kind === 'local') computersListeners.add(onComputers)
    const onSetup = (push: SetupPush): void => sendFrame(push)
    if (principal.kind === 'local') setupListeners.add(onSetup)
    // Add-ons and skills: every list after a change, and this host's add-on status, to every client.
    const offStores = storePush.onPush(sendFrame)
    // A model-test run moved: his windows read it again (its push names no thread).
    const offTests = (() => {
      const fn = (push: ModelTestsPush): void => sendFrame(push)
      testPushes.add(fn)
      return () => testPushes.delete(fn)
    })()
    // Computer use: the service and the live sessions to every client; the bridge's calls die with this socket.
    const offComputer = computerRpc.onPush(sendFrame)
    const offComputerSettings = computerSettings.onPush(sendFrame)
    const computerSocket = computerRpc.socket()
    // Add-on grants: every view of this host after a change, never a value.
    const offGrants = addonGrants.onChange((grants) => sendFrame({ push: 'addon-grants', grants }))
    // Work: the switch's state and every module's pushes, to every client; a bridge call's tools stop with this socket.
    const offWork = onWorkPush(sendFrame, principal)
    const workSocket = new AbortController()

    // Each request runs with a place for its handler's words on the stall log's lines (stalls.ts noteRequest).
    ws.on('message', (data) => withRequestNotes(async () => {
      let raw: unknown
      const message = String(data)
      // A window's word on its parts (src/shared/answerParts.ts): `#parts` turns them on, `#ack <chars>` paces them.
      // `#window <secret>` is the app's own window saying so (src/shared/windowProof.ts).
      if (message.charCodeAt(0) === 35) {
        if (message === PARTS_HELLO) parts.enable()
        else {
          const held = readAck(message)
          if (held !== null) parts.ack(held)
          else {
            const said = readWindow(message)
            if (said !== null) markOwnWindow(principal, LOCAL_PRINCIPAL, said, options.windowSecret)
            else {
              // An isolated copy's owner (src/main/ownerKey.ts): a proof's script, never a host on his own data.
              const owner = readOwner(message)
              if (owner !== null) markOwnerKey(principal, owner, options.ownerKey)
            }
          }
        }
        return
      }
      try {
        raw = JSON.parse(message)
      } catch {
        return
      }
      // A bare local socket hears the wall's own words before its request is read (localCaller.ts): a refused caller
      // learns why whatever it sent with the method, and nothing of a request it may not make is parsed.
      if (bareLocal(principal)) {
        const { id, method, params } = (raw ?? {}) as { id?: unknown; method?: unknown; params?: unknown }
        if (typeof id === 'string' && typeof method === 'string' && Object.hasOwn(METHOD_CAPABILITY, method)) {
          const notHis = localRefusal(principal, { method: method as ClientRequest['method'], params }, localAt)
          if (notHis) return sendFrame({ id, ok: false, error: notHis })
        }
      }
      // An effort a newer client names and this host does not know is read as none given (softEfforts.ts).
      const parsed = ClientRequestSchema.safeParse(softRequest(raw))
      if (!parsed.success) {
        // Another computer's request this host cannot read: version skew, said once per link and method (remote/linkRefusals.ts).
        if (principal.kind === 'remote') linkRefusals.note(connection, keyWords(principal), methodWord((raw as { method?: unknown })?.method), badRequestWords(parsed.error.issues))
        const id = (raw as { id?: string })?.id
        if (id) sendFrame({ id, ok: false, error: (raw as { method?: unknown })?.method === 'work.reveal' ? REVEAL_INVALID : `bad request: ${parsed.error.message}` })
        return
      }
      // `lane: 'ui'` rides beside the method (lane.ts); the schema strips it.
      // Set in place: an intersection of the lane with every request's shape is more than the compiler will spell out.
      const req: ClientRequest = parsed.data
      if ((raw as { lane?: unknown }).lane === 'ui') (req as { lane?: 'ui' }).lane = 'ui'
      parts.mark(req.id, req.method, 'params' in req ? ((req.params as { sessionId?: unknown } | undefined)?.sessionId as string | undefined) : undefined)
      if (dropAnswers.take(req.method)) dropped.add(req.id)
      if (failAnswers.take(req.method)) return sendFrame({ id: req.id, ok: false, error: FAILED_ANSWER })
      // TEMP_CODE_PEER_DELAY_MS (peerDelay.ts): a proof's slow box.
      if (PEER_DELAY_MS > 0) await peerDelay(principal.kind, PEER_DELAY_MS)
      const refused = callerRefusal(req)
      if (refused) {
        if (principal.kind === 'remote' && LINK_STEPS.has(req.method)) linkRefusals.note(connection, keyWords(principal), req.method, refused)
        return sendFrame({ id: req.id, ok: false, error: refused })
      }
      // His own presses the table leaves to operate: an answer to a card, a batch's steps, a thread's rules, Take over (localCaller.ts `OWNER_PRESSES`).
      const notHis = OWNER_PRESSES.has(req.method) ? ownerPressRefusal(principal, req.method, localAt) : null
      if (notHis) return sendFrame({ id: req.id, ok: false, error: notHis })
      // An app.* call answers as the thread it names: only with that thread's own bridge token (apptools.ts).
      const notOwn = bridgeCallRefusal(req.method, (raw as { params?: unknown }).params)
      if (notOwn) return sendFrame({ id: req.id, ok: false, error: notOwn })
      // The code tools are not a Work thread's, whichever harness asks.
      const notWork = workBridgeRefusal(req.method, (raw as { params?: unknown }).params, (id) => registry.get(id))
      if (notWork) return sendFrame({ id: req.id, ok: false, error: notWork })
      const startedAt = Date.now()
      // The slow-request line names the lane and the wait in the bulk gate (a join never ran its own).
      let lane: Lane | null = null
      let gateMs: number | null = null
      const requestKey = `${connection}:${req.id}`
      trackRequest(requestKey, req.method)
      // His window's own asks, kept for a line about a window that stops answering (stalls.ts `windowAsksField`).
      if (mine()) noteWindowAsk(req.method)
      // Read and set before the first wait below, so frames keep the order they came in: a build that sends its sync
      // calls right behind peer.register is judged as registered.
      const registeringBefore = registering
      let registered = (): void => {}
      if (req.method === 'peer.register') {
        const mine = new Promise<void>((done) => (registered = done))
        registering = mine
        void mine.then(() => {
          if (registering === mine) registering = null
        })
      }
      try {
        // A remote key names paths only inside the app-managed roots; the
        // refusal is one typed error that never carries the path. Ahead of
        // the lane gate: a bulk request never joins one it may not make.
        await fenceCallerRequest(req)
        // A call made as a computer answers only on that computer's registered socket (remote/peerBound.ts). The
        // refusal waits for `peers.identity.enforce`; until then the call runs and the miss is counted for identity.check.
        if (principal.kind !== 'local' && isBound(req.method)) {
          if (registeringBefore) await registeringBefore
          const miss = boundMiss({
            method: req.method,
            params: (req as { params?: unknown }).params,
            local: false,
            connection,
            connectionOf: (id) => peerCalls.connectionOf(id),
            environmentOf: (c) => peerCalls.environmentOf(c)
          })
          if (miss) {
            const refuse = peerIdentities.enforcing()
            boundWatch.note(miss, principal.name, refuse, Date.now())
            if (refuse) throw new Error(miss.words)
          }
        }
        // A cancel names a bulk read of this socket's alone (lane.ts): the gate keys it by socket and id.
        if (req.method === 'request.cancel') {
          const cancelled = laneGate.cancel(`${connection}\0${req.params.id}`)
          return sendFrame(cancelled ? { id: req.id, ok: true, result: { cancelled: true } } : { id: req.id, ok: false, error: CANCEL_REFUSED })
        }
        // The lane gate (lane.ts): interactive and normal run now; bulk waits
        // its turn and a duplicate shares the answer of the one before it.
        lane = laneOf(req, focus)
        if (lane === 'bulk') {
          // A read joins whoever asked first and runs even if this socket
          // closes (they want it); this socket's own request is dropped once
          // it closed (a watch must not register for a closed socket).
          const key = bulkKey(req)
          const answer = await laneGate.run(
            lane,
            key,
            (signal) => {
              gateMs = Date.now() - startedAt
              return key === null && socketClosed ? Promise.resolve(null) : withRequestSignal(signal, () => captureAnswer(req))
            },
            `${connection}\0${req.id}`,
            req.method
          )
          if (answer) sendFrame({ ...answer, id: req.id })
        } else await serve(req, sendFrame)
      } catch (err) {
        // Cancelled by its own socket: no answer goes out.
        if (err instanceof LaneCancelled) return
        sendFrame({
          id: req.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        })
      } finally {
        registered()
        // A request this slow held the main thread or waited behind
        // something that did; either way the boot log should say which.
        untrackRequest(requestKey)
        const ms = Date.now() - startedAt
        countWorkCall(req.method, ms)
        if (isSlowRequest(req.method, ms)) {
          bootNote('slow-request', `${req.method} ${ms}ms`)
          recordSlowRequest(req.method, ms, lane === null ? undefined : { lane, gateMs })
        }
      }
    }))

    /** A managed computer's word past its key (devices/managedFence.ts): a Work row granted back, or a refusal. */
    const managedRule = (req: ClientRequest): ReturnType<typeof managedRequestRule> => {
      if (principal.kind !== 'remote' || !principal.caps.includes('device')) return null
      const envId = deviceBindings.provedEnv(connection)
      const managed = managedBound(envId)
      if (!managed) return null
      return managedRequestRule(req, { managed, peerSocket: peerCalls.environmentOf(connection) === envId }, {
        sectorOfWorkspace: (id) => {
          const w = registry.listWorkspaces().find((x) => x.id === id)
          return w && workspaceKindOf(w) === 'work' ? (w.sector ?? null) : null
        },
        workspaceOfRoutine: (id) => {
          try {
            // work/routines/store.ts ROUTINES_TABLE, named here so the index loads no Work module
            return (db.prepare(`SELECT workspace_id FROM work_routines WHERE id = ?`).get(id) as { workspace_id: string } | undefined)?.workspace_id ?? null
          } catch {
            return null // no routines table: Work never ran here
          }
        },
        hasSector: (sector) => registry.listWorkspaces().some((w) => workspaceKindOf(w) === 'work' && w.sector === sector)
      })
    }

    /** What this caller may not ask, by its key (capabilities, a relayed lane, a given computer's socket, the managed fence, sync options); null when it may. */
    const callerRefusal = (req: ClientRequest): string | null => {
      // This host's own socket: his window passes whole; a socket that proved nothing is held as a reader and operator (localCaller.ts).
      if (principal.kind === 'local') return localRefusal(principal, req, localAt)
      // On a computer the box marks managed: no order from afar, whatever lane carried it (devices/managedFence.ts).
      const lane = managedHere.laneRefusal(req.method)
      if (lane) return lane
      const managed = managedRule(req)
      if (managed && 'refused' in managed) return managed.refused
      // Plan one's manage table (D1b): a far setter the caller's column and this computer's kind allow stands in for the key's own row and the fence.
      const manage = manageRule(principal, req.method, (req as { params?: unknown }).params)
      if (manage && 'refused' in manage) return manage.refused
      return (
        (managed || manage ? null : capabilityRefusal(givers.withGive(principal), req)) ??
        relayedRefusal(principal, req.method) ??
        givenHostRefusal(principal, req.method) ??
        (manage ? null : ownFenceRefusal(principal, req.method, requiredCapability(req))) ??
        deviceBindings.socketRefusal(principal, connection, req.method) ??
        (syncPolicyBookRef?.refusal(syncCallerEnvRef?.(principal, connection) ?? null, req.method) ?? null) ??
        // A computer's own row: memory, agent settings and a linked computer's themes stop here when off.
        (syncPolicyBookRef ? null : hereRefusal(req.method, (k) => syncPolicyHere.value(k), !!peerCalls.environmentOf(connection))) ??
        null
      )
    }

    /** What the listener's path fence knows of this host. */
    const callerFence = (): CallerFence => ({
      roots: remoteRoots(),
      attachmentRoots: [ATTACH_DIR],
      denied: [computerHistoryRoot],
      self: environmentId,
      secret: isOwnerSecret,
      holds: (real) => ownerHolds(real, ownerReadRules),
      projectCwd: (id) => registry.getProject(id)?.cwd
    })
    /** Whether this caller may name a folder by its path: the fence's own answer for a listing of it. */
    const mayNamePath = (path: string): boolean => {
      if (principal.kind === 'local') return true
      try {
        fenceCaller({ id: 'fence', method: 'fs.listPath', params: { path } } as ClientRequest, principal, callerFence())
        return true
      } catch {
        return false
      }
    }
    /** The path fence for a remote caller: throws when the request names a path it may not. */
    const fenceCallerRequest = async (req: ClientRequest): Promise<void> => {
      if (principal.kind === 'local') return
      // A remote key names paths only inside the app-managed roots; the
      // refusal is one typed error that never carries the path.
      // His own desktop reads past them, but never a key, a sign-in or the app's data (remote/ownerReads.ts).
      // The same deny for a file named through a project id or inside a cwd, and for a copy that would carry it out.
      fenceCaller(req, principal, callerFence())
      // and a write by path into a library others can open goes through Files, never the generic verbs
      if (req.method.startsWith('fs.')) {
        const { fsPathRefusal } = await import('./work/files/policy')
        const shared = fsPathRefusal({ db, host: environmentId, dataDir: options.dataDir ?? dirname(dbPath) }, req.method, (req as { params?: unknown }).params)
        if (shared) throw new Error(shared)
      }
    }

    /** One step of a folded create (createSteps.ts), run as the request this caller would have sent: its key's
     *  refusals, the path fence, then the one dispatcher. Resolves with the answer's result; throws its error. */
    let stepSeq = 0
    const runStep = async (req: ClientRequest): Promise<unknown> => {
      const refused = callerRefusal(req) ?? (OWNER_PRESSES.has(req.method) ? ownerPressRefusal(principal, req.method, localAt) : null) ?? workBridgeRefusal(req.method, (req as { params?: unknown }).params, (id) => registry.get(id))
      if (refused) throw new Error(refused)
      await fenceCallerRequest(req)
      const answer = await captureAnswer(req)
      if (!answer) throw new Error(`${req.method} gave no answer`)
      if (!answer.ok) throw new Error(answer.error)
      return answer.result
    }

    /** A scope's thread defaults as `defaults.get` answers them: its own set, else the global set, else the built-in one. */
    const defaultsScope = (workspaceId: string | null) => {
      const scoped = registry.getThreadDefaults(workspaceId)
      return {
        defaults: scoped ?? (workspaceId ? registry.getThreadDefaults(null) : null) ?? DEFAULT_THREAD_DEFAULTS,
        overridden: scoped !== null,
        home: rulesSync.homeFor(workspaceId)
      }
    }

    /** What a handler threw, answered. */
    const refuse = (req: ClientRequest, sendFrame: (frame: ServerFrame) => void, err: unknown): void => sendFrame({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
    /** One request, answered through `sendFrame`: the socket's own, or a
     *  bulk request's capture (captureAnswer). Pushes a handler makes go to
     *  the socket either way.
     *
     *  Its way is three functions, each handing on what it does not answer, for
     *  the typecheck alone: every `if (req.method === …) return` narrows the
     *  union of all requests, and every later `req` walks back through them.
     *  In one function that was 64 of the 81 s of the main process's check. A
     *  function's own `req` starts from the whole union again. */
    const serve = async (req: ClientRequest, sendFrame: (frame: ServerFrame) => void): Promise<void> => {
      try {
        // A pull marks the socket as another host's main process: it hears
        // every later rotation (never a renderer, which never pulls).
        if (req.method === 'page.read') {
          const html = await readPage(req.params.sessionId, req.params.pageId)
          return sendFrame({ id: req.id, ok: true, result: { html } })
        }
        if (req.method === 'media.read') {
          const range = await readMediaRange(req.params.token, req.params.offset, req.params.length)
          return sendFrame({ id: req.id, ok: true, result: range })
        }
        if (req.method === 'accounts.pull') {
          // The puller is the host the socket registered as, when it did; else the one it names, which only a box that
          // does not enforce identities lets this far (remote/peerBound.ts). An add-on grant goes only to its scope's home.
          // A given computer pulls as the env id its socket proved, never one it names (devices/binding.ts).
          const device = principal.kind === 'remote' && principal.caps.includes('device')
          const puller = device ? deviceBindings.provedEnv(connection) : (peerCalls.environmentOf(connection) ?? req.params.from)
          if (!puller) throw new Error('forbidden: accounts.pull needs this socket\'s proof')
          const answer = await accountSync.handlePull(puller, req.params)
          if (principal.kind === 'remote') unsubscribeAccounts ??= accountSync.subscribe(sendFrame, puller)
          return sendFrame({ id: req.id, ok: true, result: answer })
        }
        // The reverse RPC (remote/peerCalls.ts): a Mac's main process registers
        // this socket and answers calls on it; then the bridge's own methods.
        if (req.method === 'peer.register' || req.method === 'peer.reply' || req.method === 'peer.chunk' || req.method === 'peer.progress') {
          if (req.method === 'peer.register' && principal.kind === 'remote') {
            if (req.params.browserEndpoints && !peerEndpointSocket) throw new Error('forbidden: browser endpoints require a peer socket')
            const refused = deviceBindings.registerRefusal(connection, principal, req.params)
            if (refused) {
              linkRefusals.note(connection, keyWords(principal), req.method, refused)
              throw new Error(refused)
            }
          }
          const peerSocket = { connection, keyId: principal.kind === 'remote' ? principal.keyId : null, keyName: principal.kind === 'remote' ? principal.name : null, remote: principal.kind === 'remote', send: sendFrame, buffered: () => ws.bufferedAmount, alive: (withinMs: number) => socketAnswers(ws, withinMs), close: () => ws.terminate() }
          let result: unknown
          try {
            // A promise only while a registration waits on the twin ping (peerCalls.ts `register`); every other answer is at hand.
            const answer = handlePeerRequest(peerCalls, peerSocket, req)
            result = answer instanceof Promise ? await answer : answer
          } catch (err) {
            // A given computer's socket proved itself just above; refused as a computer, it is unproved again.
            const words = err instanceof Error ? err.message : ''
            if (req.method === 'peer.register' && (words.startsWith(IDENTITY_HELD) || words.startsWith(IDENTITY_TWIN))) deviceBindings.dropConnection(connection)
            throw err
          }
          if (req.method === 'peer.register') {
            hostsTable.take(req.params.from, req.params.facts ?? {}, true)
            if (req.params.browserEndpoints) {
              peerBrowserEndpoints.receive('inbound', req.params.from, req.params.browserEndpoints)
              return sendFrame({ id: req.id, ok: true, result: { ...(result as PeerRegisterResult), browserEndpoints: localBrowserEndpoints() } })
            }
          }
          return sendFrame({ id: req.id, ok: true, result })
        }
        // A Mac's side of a forwarded dev server (remote/portForward.ts), only from the socket it registered on.
        if (req.method === 'ports.bound' || req.method === 'ports.open' || req.method === 'ports.data' || req.method === 'ports.close' || req.method === 'ports.offer') {
          if (principal.kind !== 'remote') throw new Error(`forbidden: ${req.method} is for another host's main process`)
          if (peerCalls.connectionOf(req.params.from) !== connection) throw new Error(`forbidden: ${req.params.from} is not registered on this socket`)
          const from = req.params.from
          switch (req.method) {
            case 'ports.bound':
              return sendFrame({ id: req.id, ok: true, result: portHost.bound(from, req.params.bound) })
            case 'ports.open':
              return sendFrame({ id: req.id, ok: true, result: await portHost.open(from, req.params.streamId, req.params.forwardId) })
            case 'ports.data':
              return sendFrame({ id: req.id, ok: true, result: await portHost.data(from, req.params.streamId, req.params.seq, req.params.data) })
            case 'ports.close':
              return sendFrame({ id: req.id, ok: true, result: portHost.close(from, req.params.streamId, req.params.seq, req.params.error) })
            case 'ports.offer':
              return sendFrame({ id: req.id, ok: true, result: portHost.offer(from, req.params.ports) })
          }
        }
        // A host's work in progress (remote/wipRefs.ts), kept by the box alone and only from the socket the host registered on.
        if (req.method === 'wip.put') {
          if (principal.kind !== 'remote') throw new Error('forbidden: wip.put is for another host\'s main process')
          if (peerCalls.connectionOf(req.params.from) !== connection) throw new Error(`forbidden: ${req.params.from} is not registered on this socket`)
          if (!wipMirror) throw new Error('refused: work in progress is kept on the box')
          return sendFrame({ id: req.id, ok: true, result: await wipMirror.handle(req.params) })
        }
        // This Mac's own forwards and their switch (Settings → Hosts).
        if (req.method === 'ports.forwards') return sendFrame({ id: req.id, ok: true, result: { hosts: macPorts.hosts() } })
        if (req.method === 'ports.setForwarding')
          return sendFrame({ id: req.id, ok: true, result: { hosts: await macPorts.setEnabled(req.params.environmentId, req.params.enabled) } })
        // A Mac pulling a staged mac.writeFile, only on the socket the call went out on (macWriteStage.ts).
        if (req.method === 'peer.pull')
          return sendFrame({ id: req.id, ok: true, result: handlePeerPull(macWriteStages, { connection, remote: principal.kind === 'remote' }, req.params) })
        if (req.method === 'relay.browserEndpoints') {
          if (!peerEndpointSocket || peerCalls.connectionOf(req.params.from) !== connection)
            throw new Error('forbidden: browser endpoints require the registered peer socket')
          const result = exchangeBrowserEndpoints('inbound', req.params.from, req.params.args.browserEndpoints)
          return sendFrame({ id: req.id, ok: true, result })
        }
        // The relay (remote/relay.ts): a host's presence and its lanes' frames, each only
        // from the socket that host registered on.
        if (req.method === 'peer.presence' || req.method === 'relay.frames' || req.method === 'relay.closed' || req.method === 'relay.notice') {
          if (principal.kind !== 'remote') throw new Error(`forbidden: ${req.method} is for another host's main process`)
          if (peerCalls.connectionOf(req.params.from) !== connection) throw new Error(`forbidden: ${req.params.from} is not registered on this socket`)
          switch (req.method) {
            case 'peer.presence': {
              if (req.params.browserEndpoints && !peerEndpointSocket) throw new Error('forbidden: browser endpoints require a peer socket')
              peerCalls.touch(connection, req.params.presence)
              const result = hostRelay.onPeerPresence(req.params.from, req.params.presence)
              hostsTable.take(req.params.from, req.params.facts)
              if (!req.params.browserEndpoints) return sendFrame({ id: req.id, ok: true, result })
              peerBrowserEndpoints.receive('inbound', req.params.from, req.params.browserEndpoints)
              return sendFrame({ id: req.id, ok: true, result: { ...result, browserEndpoints: localBrowserEndpoints() } })
            }
            case 'relay.frames':
              peerCalls.touch(connection)
              return sendFrame({ id: req.id, ok: true, result: hostRelay.onFrames(req.params.from, req.params.socketId, req.params.frames, req.params.batchSeq) })
            case 'relay.closed':
              return sendFrame({ id: req.id, ok: true, result: hostRelay.onClosed(req.params.from, req.params.socketId, req.params.reason) })
            case 'relay.notice':
              return sendFrame({ id: req.id, ok: true, result: hostRelay.onNotice(req.params.from, req.params.notice) })
          }
        }
        // A proof seam: this isolated instance's screen and power state (src/main/presence.ts).
        if (req.method === 'presence.set') {
          const set = (presence as { set?: (patch: { screen?: ScreenState; power?: PowerState }) => unknown }).set
          if (process.env.TEMP_CODE_E2E_PRESENCE !== '1' || !process.env.TEMP_CODE_USER_DATA || !set)
            throw new Error('presence.set is a proof seam (TEMP_CODE_E2E_PRESENCE=1 on an isolated instance)')
          return sendFrame({ id: req.id, ok: true, result: set.call(presence, req.params) })
        }
        // Another host reporting on a thread it runs for this one (remote/crossHostThreads.ts): a settle, or a batch landing.
        if (req.method === 'crossHost.settled' || req.method === 'crossHost.landing' || req.method === 'crossHost.status' || req.method === 'crossHost.child') {
          if (principal.kind !== 'remote') throw new Error(`forbidden: ${req.method} is for another host's main process`)
          const from = peerCalls.environmentOf(connection) ?? req.params.from
          return sendFrame({
            id: req.id,
            ok: true,
            result:
              req.method === 'crossHost.settled'
                ? crossHostAgents.settled(from, req.params)
                : req.method === 'crossHost.status'
                  ? crossHostAgents.status(from, req.params)
                  : req.method === 'crossHost.child'
                    ? crossHostAgents.child(from, req.params)
                    : crossHostAgents.landing(from, req.params)
          })
        }
        // One of his computers asking for a thread on another it has no link to: the box carries it (remote/threadForward.ts).
        if (req.method === 'thread.forward') {
          if (principal.kind !== 'remote') throw new Error('forbidden: thread.forward is for another host\'s main process')
          const asker = peerCalls.environmentOf(connection)
          if (!asker) throw new Error('thread.forward needs a registered peer: send peer.register on this socket first')
          return sendFrame({ id: req.id, ok: true, result: await threadForward.forward(asker, req.params) })
        }
        // A Mac bridge call for another of his computers: the box carries it (lane N3, remote/bridgeForward.ts).
        if (req.method === 'bridge.forward') {
          if (principal.kind !== 'remote') throw new Error('forbidden: bridge.forward is for another host\'s main process')
          const asker = peerCalls.environmentOf(connection)
          if (!asker) throw new Error('bridge.forward needs a registered peer: send peer.register on this socket first')
          return sendFrame({ id: req.id, ok: true, result: await bridgeForward.forward(asker, req.params) })
        }
        // Another host asking for a thread here (the Mac → the box): the thread.* methods as requests, the caller the socket's registration.
        if (req.method.startsWith('thread.')) {
          if (principal.kind !== 'remote') throw new Error(`forbidden: ${req.method} is for another host's main process`)
          const served = crossHostThreads.handleRequest(req.method, 'params' in req ? req.params : undefined, peerCalls.environmentOf(connection))
          if (served) return sendFrame({ id: req.id, ok: true, result: await served })
        }
        if (req.method === 'deploy.master') return sendFrame({ id: req.id, ok: true, result: masterRelease.current() })
        // The giver (devices/giver.ts): the Mac's claim on its first link after the upgrade, the record, the box's own move.
        if (req.method === 'devices.claimGiver') {
          if (principal.kind !== 'remote') throw new Error('forbidden: devices.claimGiver is for another host\'s main process')
          return sendFrame({ id: req.id, ok: true, result: givers.claim(principal, req.params.identity, req.params.name, req.params.proof) })
        }
        if (req.method === 'devices.giver') return sendFrame({ id: req.id, ok: true, result: { giver: givers.giver(), upgradeAt: givers.upgradeAt() } })
        // The giver's own window: its Computers group (devices/giverDevices.ts), what the box heard merged in.
        // Single-flight + short TTL + bounded remote timeouts so slow peer links never pile up 7–16 s stalls,
        // without caching degraded timeout/error fallbacks.
        if (req.method === 'devices.computers') {
          const result = await computersReadCache.get(async () => {
            const link = boxLink()
            const [bindingsRead, giverRead, offersRead] = await Promise.all([
              link
                ? withTimeoutStatus(link.request<{ bindings: DeviceBinding[] }>('devices.list').then((a) => a.bindings), [] as DeviceBinding[])
                : Promise.resolve({ value: [] as DeviceBinding[], ok: true }),
              link
                ? withTimeoutStatus(link.request<{ giver: GiverRecord | null }>('devices.giver').then((a) => a.giver), null as GiverRecord | null)
                : Promise.resolve({ value: null as GiverRecord | null, ok: true }),
              withTimeoutStatus(giverOffers.offered(), [])
            ])
            // The box's own row: what it holds of what this Mac gives (static grants, the ones it refreshes) and the last sync.
            const box = link ? { envId: link.id, name: link.env.name, holds: boxHolds(giverSource, link.id), syncedAt: link.lastSyncAt ?? null } : null
            return {
              value: { computers: giverDevices.rows(bindingsRead.value), giver: giverRead.value, box, offers: offersRead.value },
              cacheable: bindingsRead.ok && giverRead.ok && offersRead.ok
            }
          })
          return sendFrame({ id: req.id, ok: true, result })
        }
        if (req.method === 'devices.computer') {
          computersReadCache.invalidate()
          try {
            const { envId, action } = req.params
            // His press on an offered sign-in (devices/giverOffers.ts).
            if (action === 'add' || action === 'decline') {
              if (!req.params.offer) throw new Error('an answer names the offer')
              return sendFrame({ id: req.id, ok: true, result: await giverOffers.answer(req.params.offer, action === 'add') })
            }
            const done =
              action === 'stop' ? await giverDevices.stop(envId)
              : action === 'start' ? await giverDevices.start(envId)
              : action === 'retry' ? await giverDevices.retry(envId)
              : (await giverDevices.remove(envId, removeEnrollment)) !== null
            return sendFrame({ id: req.id, ok: true, result: { ok: done } })
          } finally {
            computersReadCache.invalidate()
          }
        }
        if (req.method === 'devices.setKind') {
          computersReadCache.invalidate()
          try {
            const k = req.params.kind
            const done = await giverDevices.setKind(req.params.envId, k.kind, k.kind === 'managed' ? { by: k.by, sector: k.sector } : undefined)
            return sendFrame({ id: req.id, ok: true, result: { ok: done } })
          } finally {
            computersReadCache.invalidate()
          }
        }
        if (req.method === 'devices.setOpen') {
          computersReadCache.invalidate()
          return sendFrame({ id: req.id, ok: true, result: { ok: giverDevices.setOpen(req.params.envId, req.params.on) } })
        }
        if (req.method === 'devices.setWatch') {
          computersReadCache.invalidate()
          return sendFrame({ id: req.id, ok: true, result: { ok: giverDevices.setWatch(req.params.envId, req.params.on) } })
        }
        if (req.method === 'devices.setAccounts') {
          computersReadCache.invalidate()
          try {
            // His press in this Mac's window, never a thread's.
            const refused = forwardRefusal(req.method, mine())
            if (refused) throw new Error(refused)
            return sendFrame({ id: req.id, ok: true, result: { ok: await giverDevices.setPicked(req.params.envId, req.params.accounts) } })
          } finally {
            computersReadCache.invalidate()
          }
        }
        if (req.method === 'devices.managed') {
          computersReadCache.invalidate()
          try {
            // His press in this Mac's window, never a thread's.
            const refused = forwardRefusal(req.method, mine())
            if (refused) throw new Error(refused)
            const { op, ...p } = req.params
            return sendFrame({ id: req.id, ok: true, result: op === 'preview' ? await giverRekeys.preview(p.envId) : await giverRekeys.start(p as RekeyStart) })
          } finally {
            computersReadCache.invalidate()
          }
        }
        // The setup link (devices/setup/makeLink.ts on the giver, useLink.ts on the computer being set up): local only.
        if (req.method.startsWith('devices.setup.')) {
          const answer = await (async (): Promise<unknown> => {
            switch (req.method) {
              case 'devices.setup.make':
                return setupLinks.make(req.params)
              case 'devices.setup.cancel':
              case 'devices.setup.deny':
                return setupLinks.cancel(req.params.pairingId)
              case 'devices.setup.allow':
                return setupLinks.allow(req.params.pairingId)
              case 'devices.setup.links':
                return { links: setupLinks.links() }
              case 'devices.setup.peek':
                return setupThisPc.peek(req.params.link)
              case 'devices.setup.start':
                return setupThisPc.start(req.params.link)
              case 'devices.setup.state':
                return setupThisPc.state()
              case 'devices.setup.retry':
                return setupThisPc.retry(req.params.step)
              case 'devices.setup.folders':
                return setupThisPc.folders(req.params.paths)
              // Setup over SSH: this computer's own ssh, its keys alone (overSsh.ts). The link rides this request only.
              case 'devices.setup.ssh':
                return (await import('./devices/setup/overSsh')).installOverSsh(req.params.target, req.params.link)
              // One checklist (devices/setup/run.ts): the giver reads a computer's record on the box, and leaves or picks it up there.
              case 'devices.setup.run': {
                const { op, envId } = req.params
                if (op === 'launch') {
                  const held = takeSetupLink()
                  return { launch: held ? launchAnswer(held, setupThisPc.linked()) : null }
                }
                if (op === 'leave' && !envId) return setupThisPc.leave(req.params.left === true)
                const link = boxLink()
                if (op === 'list') return link ? link.request<{ runs: SetupRun[] }>('devices.run', { op: 'get' }) : { runs: [] }
                if (!link) throw new Error('The box is not connected')
                if (!envId) throw new Error('refused: name the computer')
                if (op === 'leave') {
                  await link.request('devices.run', { op: 'leave', envId, left: req.params.left === true })
                  return { ok: true }
                }
                const { runs } = await link.request<{ runs: SetupRun[] }>('devices.run', { op: 'get', envId })
                return { run: runs[0] ?? null }
              }
            }
            throw new Error(`unknown method ${req.method}`)
          })()
          return sendFrame({ id: req.id, ok: true, result: answer })
        }
        // A proof's seam (contract-devices.ts `devices.proof`): a computer given without the setup link (M4).
        if (req.method === 'devices.proof') {
          if (process.env.TEMP_CODE_E2E_DEVICES !== '1' || !process.env.TEMP_CODE_USER_DATA) throw new Error('devices.proof is a proof seam (TEMP_CODE_E2E_DEVICES=1 on an isolated instance)')
          const a = (req.params.args ?? {}) as Record<string, any>
          switch (req.params.op) {
            case 'identity':
              return sendFrame({ id: req.id, ok: true, result: { envId: environmentId, identity: deviceIdentity.publicIdentity() } })
            case 'give': {
              const link = boxLink()
              if (!link) throw new Error('no box link')
              await link.request('devices.activate', { envId: a.envId, keyId: a.keyId, identity: a.identity, generation: a.generation, name: a.name })
              giverDevices.add({ envId: a.envId, name: a.name, identity: a.identity, generation: a.generation, accounts: true })
              const activated = await giverDevices.activate(a.envId, { box: { envId: link.id, origin: link.env.routes[0]?.url ?? '' }, giver: { envId: environmentId, name: hostLabel() } })
              const manifested = await giverDevices.manifest(a.envId)
              return sendFrame({ id: req.id, ok: true, result: { activated, manifested } })
            }
            case 'post': {
              const link = boxLink()
              if (!link) throw new Error('no box link')
              const answer = await link.request('devices.post', { letter: a.letter }).then((r) => ({ ok: true, result: r }), (err: Error) => ({ ok: false, error: err.message }))
              return sendFrame({ id: req.id, ok: true, result: answer })
            }
            case 'pin': {
              await given!.pinGiver({ giver: a.giver, box: a.box, boxKey: a.boxKey, generation: a.generation })
              const added = await handleRemote({ id: req.id, method: 'remote.environments.add', params: { url: a.box.origin, key: a.boxKey, name: a.name, sealed: true } } as never, remoteContext)
              peers.refresh()
              return sendFrame({ id: req.id, ok: true, result: { environment: added.handled ? added.result : null } })
            }
            case 'apply':
              return sendFrame({ id: req.id, ok: true, result: { applied: await given!.apply(a.letter) } })
            case 'state': {
              const pins = given!.pins()
              return sendFrame({ id: req.id, ok: true, result: { pinned: pins ? { giver: pins.giver, box: pins.box, generation: pins.generation } : null, state: given!.state() } })
            }
          }
        }
        // Whose id a registration is (remote/peerIdentity.ts): the check ahead of `peers.identity.enforce`, the switch, and the way out.
        if (req.method === 'identity.check' || req.method === 'identity.enforce') {
          const check = (): IdentityCheck => {
            const names = new Map(hostRelay.hosts().map((host) => [host.environmentId, host.name]))
            const ids = [...new Set([...names.keys(), ...peerCalls.registeredIds()])]
            const computers = ids.map((id) => {
              const hardware = peerCalls.hardwareOf(id)
              return { environmentId: id, name: names.get(id) ?? peerCalls.info(id)?.name ?? peerCalls.nameOf(id), ...(hardware === undefined ? {} : { registered: { hardware } }) }
            })
            return identityCheck({ enforce: peerIdentities.enforcing(), computers, held: peerIdentities.all(), models: req.params?.models, except: req.params?.except, bound: { since: boundWatch.since, misses: boundWatch.list() } })
          }
          if (req.method === 'identity.check') return sendFrame({ id: req.id, ok: true, result: check() })
          if (req.params.on) {
            const ready = check()
            if (!ready.safe) throw new Error(`peers.identity.enforce stays off: ${ready.why.join('; ')}`)
          }
          peerIdentities.setEnforcing(req.params.on)
          return sendFrame({ id: req.id, ok: true, result: { enforce: peerIdentities.enforcing(), check: check() } })
        }
        if (req.method === 'identity.clear') {
          const was = peerIdentities.clear(req.params.environmentId)
          return sendFrame({ id: req.id, ok: true, result: { cleared: was !== null, was } })
        }
        if (req.method === 'identity.own') {
          const took = options.ownIdentity?.() ?? null
          if (took) console.log(`[identity] environment.json now holds this machine's stamp (was ${took.was ?? 'none'})`)
          return sendFrame({ id: req.id, ok: true, result: took })
        }
        // A copy's ask to replace the computer that holds an id (remote/peerIdentity.ts), and his answer to it.
        if (req.method === 'identity.replace.request') {
          const state = peerIdentities.request(req.params.environmentId, req.params)
          return sendFrame({ id: req.id, ok: true, result: { state } })
        }
        if (req.method === 'identity.replace.state') return sendFrame({ id: req.id, ok: true, result: { state: peerIdentities.replaceState(req.params.environmentId, req.params.hardware) } })
        if (req.method === 'identity.replace.allow' || req.method === 'identity.replace.decline') {
          const caller = peerCalls.environmentOf(connection)
          const identity =
            req.method === 'identity.replace.allow'
              ? peerIdentities.allowReplace(req.params.environmentId, caller ? (peerCalls.hardwareOf(caller) ?? null) : null)
              : peerIdentities.declineReplace(req.params.environmentId)
          hostRelay.broadcast()
          return sendFrame({ id: req.id, ok: true, result: { identity } })
        }
        if (req.method === 'devices.setGiver') return sendFrame({ id: req.id, ok: true, result: { giver: givers.set(req.params.keyId, undefined, req.params.name) } })
        // Given computers (devices/binding.ts, mailbox.ts, farewell.ts): the giver binds, posts and removes; a computer's proved socket reads and acks its own.
        if (req.method === 'devices.challenge') return sendFrame({ id: req.id, ok: true, result: deviceBindings.challenge(connection, principal) })
        if (req.method === 'devices.activate') {
          // A link that ended takes its pending key with it before anything binds.
          setupPairings.expire()
          return sendFrame({ id: req.id, ok: true, result: deviceMailbox.activate(req.params) })
        }
        if (req.method === 'devices.setupProof') return sendFrame({ id: req.id, ok: true, result: setupPairings.proof(req.params.pairingId) })
        if (req.method === 'devices.post') return sendFrame({ id: req.id, ok: true, result: deviceMailbox.post(req.params.letter as unknown as Letter) })
        if (req.method === 'devices.list') return sendFrame({ id: req.id, ok: true, result: deviceMailbox.list() })
        if (req.method === 'devices.remove') {
          const removed = farewell.remove(req.params.envId)
          return sendFrame({ id: req.id, ok: true, result: { ...removed, wrote: await farewell.wrote(req.params.envId) } })
        }
        // A computer's setup record: a device socket speaks for the id it proved; the giver's key reads and leaves any; no other key.
        if (req.method === 'devices.run') {
          const device = principal.kind === 'remote' && principal.caps.includes('device')
          const proved = device ? deviceBindings.provedEnv(connection) : null
          if (device && !proved) throw new Error("forbidden: devices.run is a computer's proved socket's")
          if (!device && principal.kind === 'remote' && principal.keyId !== givers.giver()?.keyId) throw new Error("forbidden: devices.run is the giver's or the computer's own")
          const { op, envId } = req.params
          if (op === 'put') return sendFrame({ id: req.id, ok: true, result: setupRuns.put(proved, req.params.run) })
          if (op === 'leave') {
            if (!envId) throw new Error('refused: leave names the computer')
            return sendFrame({ id: req.id, ok: true, result: setupRuns.leave(proved, envId, req.params.left === true) })
          }
          const one = proved ?? envId
          const runs = one ? [setupRuns.get(one)].filter((r) => r !== null) : setupRuns.list()
          return sendFrame({ id: req.id, ok: true, result: { runs } })
        }
        if (req.method === 'devices.offers') {
          if (req.params?.done) deviceOffers.done(req.params.done)
          return sendFrame({ id: req.id, ok: true, result: deviceOffers.list() })
        }
        if (req.method === 'devices.offer') {
          const envId = deviceBindings.provedEnv(connection)
          if (!envId) throw new Error('forbidden: devices.offer is a given computer\'s proved socket\'s')
          return sendFrame({ id: req.id, ok: true, result: deviceOffers.offer(envId, req.params.offer) })
        }
        if (req.method === 'devices.kind') {
          const was = deviceBindings.get(req.params.envId)?.computerKind
          const set = deviceBindings.setKind(req.params)
          if (!set.ok) throw new Error(set.error)
          // `own` on or off: the computer's sockets open again and hold what the binding now says.
          if ((was === 'own') !== (set.binding.computerKind === 'own')) remoteAuth.capsChanged(set.binding.keyId)
          // A computer no longer one of his own takes back what it offered.
          deviceOffers.sweep()
          hostRelay.broadcast()
          // the dev servers it sees, and who sees its own, follow its new kind at once (lane N4)
          portHost.refresh()
          // what it watches now went by its old kind: its streams end, and the next open asks the watch rule again
          videoRelay.revoke(set.binding.keyId)
          videoRelay.endWhere((s) => s.tag === `published:${set.binding.envId}`, 'ended')
          // The giver hears it, whoever set it: a managed computer's next manifest is empty (devices/managedFence.ts).
          toGiver({ push: 'device-kind', envId: set.binding.envId, kind: set.binding.computerKind, managed: set.binding.managed })
          // Its sync options follow its kind's defaults and limits: it reads its row again.
          peerCalls.push(set.binding.envId, { push: 'sync.policy' })
          return sendFrame({ id: req.id, ok: true, result: { binding: set.binding } })
        }
        // An old full key swapped for a device key (devices/rekey.ts): the giver's steps, then the computer's own.
        if (req.method === 'devices.rekey') {
          const p = req.params
          const result = p.op === 'preview' ? rekeys.preview(p.envId) : p.op === 'start' ? rekeys.start(principal, p) : p.op === 'list' ? rekeys.list() : rekeys.abort(p.envId)
          return sendFrame({ id: req.id, ok: true, result })
        }
        if (req.method === 'devices.rekeyStep') {
          const p = req.params
          const result = p.op === 'claim' ? await rekeys.claim(connection, principal, p) : p.op === 'prove' ? rekeys.prove(connection, principal, p) : rekeys.finish(connection, principal, p)
          return sendFrame({ id: req.id, ok: true, result })
        }
        if (req.method === 'remote.ticket') return sendFrame({ id: req.id, ok: true, result: socketTicket(remoteAuth, principal) })
        if (req.method === 'devices.ticket') {
          const envId = deviceBindings.provedEnv(connection)
          if (!envId || principal.kind !== 'remote') throw new Error('forbidden: devices.ticket is a given computer\'s proved socket\'s')
          return sendFrame({ id: req.id, ok: true, result: remoteAuth.mintTicket(principal, envId) })
        }
        if (req.method === 'devices.mail' || req.method === 'devices.ack') {
          const envId = deviceBindings.provedEnv(connection)
          if (!envId) throw new Error(`forbidden: ${req.method} is a given computer's proved socket's`)
          return sendFrame({ id: req.id, ok: true, result: req.method === 'devices.mail' ? deviceMailbox.mail(envId) : deviceMailbox.ack(envId, req.params.ack) })
        }
        if (req.method === 'work.standIn.ensure') {
          const { standIns } = await import('./work/home/standIn')
          const result = await standIns((work ?? await workUp).ctx).receive(req.params, principal, peerCalls.environmentOf(connection) ?? null)
          return sendFrame({ id: req.id, ok: true, result })
        }
        // Work: the switch, the bridge's tool methods and every pillar's own methods, through the one mount.
        if (isWorkMethod(req.method)) {
          const worked = await (work ?? (await workUp)).handle(req, acting(), { signal: workSocket.signal, send: sendFrame, peer: peerCalls.environmentOf(connection) ?? (peerEndpointSocket ? null : undefined) })
          if (worked.handled) return sendFrame({ id: req.id, ok: true, result: worked.result })
        }
        return serveShared(req, sendFrame)
      } catch (err) {
        refuse(req, sendFrame, err)
      }
    }
    const serveShared = async (req: ClientRequest, sendFrame: (frame: ServerFrame) => void): Promise<void> => {
      try {
        const planned = handleProjectPlan(req, projectPlans)
        if (planned.handled) return sendFrame({ id: req.id, ok: true, result: planned.result })
        if (req.method === 'batch.summarize') {
          // It archives his updates and marks them seen: his press alone, never a thread's shell or a key that is not his.
          const by = userTextByOf(acting())
          if (!writtenByOwner(by)) throw new Error('Only the owner can ask for a summary.')
          return sendFrame({ id: req.id, ok: true, result: await statusSummaries.ask(req.params.masterId, by) })
        }
        if (req.method === 'batch.log') return sendFrame({ id: req.id, ok: true, result: await batchLog.page(req.params.masterId, req.params.before, req.params.limit) })
        if (req.method === 'batch.board') boardWatch.ask(connection, req.params.masterId)
        // Marked as the ask comes, before its answer: a line that lands meanwhile is pushed, and folded over it.
        if (req.method === 'batch.masters') {
          askedMasters = true
          lastHeard.clear()
        }
        if (req.method.startsWith('sister.')) {
          switch (req.method) {
            case 'sister.get': {
              let watched = sisterWatch.get(connection)
              if (!watched) sisterWatch.set(connection, (watched = new Map()))
              const prev = watched.get(req.params.masterId)
              if (prev) {
                if (req.params.deltas && !prev.deltas) {
                  prev.deltas = true
                  if (prev.legacyTimer) {
                    clearTimeout(prev.legacyTimer)
                    prev.legacyTimer = null
                  }
                  prev.pendingLegacy = null
                }
              } else {
                watched.set(req.params.masterId, {
                  deltas: Boolean(req.params.deltas),
                  lastLegacyAt: 0,
                  legacyTimer: null,
                  pendingLegacy: null
                })
              }
              // Warming tunes settings and boots an idle harness, so require the same caller gate as `sister.open` (operate).
              const warm =
                Boolean(req.params.warm) &&
                callerRefusal({ id: req.id, method: 'sister.open', params: { masterId: req.params.masterId, text: '' } }) === null
              return sendFrame({
                id: req.id,
                ok: true,
                result: await sisters.viewAsync(req.params.masterId, req.params.before, req.params.limit, { warm })
              })
            }
            case 'sister.open':
              await sisters.open(req.params.masterId, req.params.text, userTextByOf(principal))
              return sendFrame({ id: req.id, ok: true, result: { ok: true } })
            case 'sister.model':
              sisters.setPick(req.params.masterId, req.params.pick)
              return sendFrame({ id: req.id, ok: true, result: { ok: true } })
            case 'sister.stop':
              await sisters.stop(req.params.masterId)
              return sendFrame({ id: req.id, ok: true, result: { ok: true } })
            case 'sister.startOver':
              await sisters.startOver(req.params.masterId)
              return sendFrame({ id: req.id, ok: true, result: { ok: true } })
            case 'sister.restore':
              await sisters.restore(req.params.masterId)
              return sendFrame({ id: req.id, ok: true, result: { ok: true } })
            case 'sister.seen':
              sisters.seen(req.params.masterId, req.params.to)
              return sendFrame({ id: req.id, ok: true, result: { ok: true } })
            case 'sister.compact':
              await sisters.compact(req.params.masterId, !!req.params.cancel)
              return sendFrame({ id: req.id, ok: true, result: { ok: true } })
            case 'sister.context':
              return sendFrame({ id: req.id, ok: true, result: await sisters.context(req.params.masterId) })
          }
        }
        // A recipe or a review bar may move under a run plan: each plan is looked at once the rules are set (runner.ts `sync`).
        // His press alone reaches here: the door refuses `batch.setRules` from anyone else (localCaller.ts `OWNER_PRESSES`).
        if (req.method === 'batch.setRules') {
          setTimeout(() => {
            for (const id of runPlans.store.masters()) void runPlans.touch(id)
          }, 0)
        }
        const batched = await handleBatch(req, batchRuns, registry, boardDigests, batchTimeline, localMasters, ownBoard ? (state) => batchRuns.desktopBoard(state) : undefined)
        if (batched.handled) return sendFrame({ id: req.id, ok: true, result: batched.result })
        const macBridged = handleMacBridge(req, macBridge)
        if (macBridged.handled) return sendFrame({ id: req.id, ok: true, result: macBridged.result })
        const vmPreview = vmPreviews ? await vmPreviews.handle(req, { connection: previewConnection, send: sendFrame }, { principal, desktop: hasDesktop(), box: true, viewer: () => videoRpc.viewerOf(principal).kind }) : { handled: false }
        if (vmPreview.handled) return sendFrame({ id: req.id, ok: true, result: vmPreview.result })
        const preview = await handleComputerPreview(
          req,
          previews,
          { connection: previewConnection, send: sendFrame },
          { principal, desktop: hasDesktop(), box: boxPreviews, viewer: () => videoRpc.viewerOf(principal).kind }
        )
        if (preview.handled) return sendFrame({ id: req.id, ok: true, result: preview.result })
        const video = await handleVideo(req, videoRpc, { principal, connection: previewConnection, connectionId: String(connection), alive: () => !socketClosed, push: sendFrame })
        if (video.handled) return sendFrame({ id: req.id, ok: true, result: video.result })
        const served = await handleServers(req, serversHost, () => ({
          press: () => hisPress(principal, { peer: peerCalls.environmentOf(connection) !== null, operator: localAt.operator }, 'Servers'),
          wide: () => ownerReader(principal),
          connection: previewConnection,
          holder: principal.kind === 'remote' ? { keyId: principal.keyId } : { local: String(connection) },
          isAt: (env) => principal.kind === 'remote' && peerCalls.registrantOf(env) === principal.keyId,
          push: sendFrame,
          alive: () => !socketClosed
        }))
        if (served.handled) return sendFrame({ id: req.id, ok: true, result: served.result })
        const watched = handleVideoWatchers(req, videoWatchers, { connection: previewConnection, send: sendFrame })
        if (watched.handled) return sendFrame({ id: req.id, ok: true, result: watched.result })
        const computerSteps = await handleComputerHistory(req, computerHistoryRpc, { connection: previewConnection, send: sendFrame })
        if (computerSteps.handled) return sendFrame({ id: req.id, ok: true, result: computerSteps.result })
        const proofHold = handleComputerProofHold(req, holds)
        if (proofHold.handled) return sendFrame({ id: req.id, ok: true, result: proofHold.result })
        const devices = await handleHostDevices(req, hostDevices, { connection, send: sendFrame })
        if (devices.handled) return sendFrame({ id: req.id, ok: true, result: devices.result })
        const macTooled = await macTools.handle(req)
        if (macTooled.handled) return sendFrame({ id: req.id, ok: true, result: macTooled.result })
        const remote = await handleRemote(
          req,
          // A bare local socket makes no key stronger than itself (localCaller.ts `BARE_MINT`).
          principal.kind === 'local' ? (bare() ? { ...remoteContext, ceiling: [...BARE_LOCAL_CAPS] } : remoteContext) : { ...remoteContext, ceiling: principal.caps, createdBy: principal.keyId }
        )
        if (remote.handled) {
          if (req.method.startsWith('remote.environments.')) peers.refresh()
          // What a bare local socket made lives a day (remote/shortKeys.ts).
          if (bare() && req.method === 'remote.keys.create') noteShort(store, { key: (remote.result as { key?: { id?: string } })?.key?.id })
          if (bare() && req.method === 'remote.pairings.create') noteShort(store, { pairing: (remote.result as { pairing?: { id?: string } })?.pairing?.id })
          return sendFrame({ id: req.id, ok: true, result: remote.result })
        }
        const harness = await handleHarness(req, harnessSync)
        if (harness.handled) return sendFrame({ id: req.id, ok: true, result: harness.result })
        const host = await handleHost(req, hostJobs, { connection, send: sendFrame, onClose: (off) => offHostLogs.push(off) })
        if (host.handled) return sendFrame({ id: req.id, ok: true, result: host.result })
        const memory = await handleMemory(req, memorySync)
        if (memory.handled) return sendFrame({ id: req.id, ok: true, result: memory.result })
        const upload = await handleAttachmentUploads(req, uploads, principal.kind === 'remote' ? `key:${principal.keyId}` : principal.kind)
        if (upload.handled) return sendFrame({ id: req.id, ok: true, result: upload.result })
        const moved = await handleSessionMove(req, sessionMover, moveAsk(req, principal, connection))
        if (moved.handled) return sendFrame({ id: req.id, ok: true, result: moved.result })
        // A given computer's headroom lands under the env id its socket proved, never the giver's or the box's (L1).
        if (req.method === 'accounts.headroom') {
          const from = deviceBindings.speakerFor(connection, principal, req.params.from)
          if (!from) throw new Error('forbidden: accounts.headroom needs this socket\'s proof')
          req.params.from = from
        }
        const extension = await handleM3a(req, m3a)
        if (extension.handled) { sendFrame({ id: req.id, ok: true, result: extension.result }); return }
        // Every local socket keeps the secret-path check, a bare one too: it is past the path fence as the window is.
        const fsGit = await handleFsGit(req, ownerReader(principal) || principal.kind === 'local' ? isOwnerSecret : undefined)
        if (fsGit.handled) return sendFrame({ id: req.id, ok: true, result: fsGit.result })
        const checkpoint = await handleCheckpoint(req, repoCheckpoints)
        if (checkpoint.handled) return sendFrame({ id: req.id, ok: true, result: checkpoint.result })
        const tests = await handleTests(req, testsRpc(), { principal, desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null })
        if (tests.handled) return sendFrame({ id: req.id, ok: true, result: tests.result })
        const lin = await handleLinear(req, linear)
        if (lin.handled) return sendFrame({ id: req.id, ok: true, result: lin.result })
        const gh = await handleGithubInbox(req, githubInbox)
        if (gh.handled) return sendFrame({ id: req.id, ok: true, result: gh.result })
        // A Work project has no code settings (workProjectGate.ts): each of their handlers below refuses one here, by the row's kind.
        const notForWork = workProjectRefusal(req, workProjectFacts)
        if (notForWork) throw new Error(notForWork)
        // A review seat is the engine's: no shell, tool or computer steers, stops or archives it; his press may.
        const seatRefused = seatDoorRefusal(req.method, (req as { params?: unknown }).params, () => needClearRefusal(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null }))
        if (seatRefused) throw new Error(seatRefused)
        return answer(req, sendFrame)
      } catch (err) {
        refuse(req, sendFrame, err)
      }
    }
    const answer = async (req: ClientRequest, sendFrame: (frame: ServerFrame) => void): Promise<void> => {
      try {
        switch (req.method) {
          case 'catalog.get':
            if (req.params?.refresh) {
              forgetCodexVersion()
              forgetClaudeTiers()
              await Promise.all([probeCatalogs(true), probeCodexTiers(store), installedCodexVersion()])
              rulesSync.catalogChanged()
            } else await Promise.all([codexTiersReady(), installedCodexVersion()])
            sendFrame({ id: req.id, ok: true, result: visibleCatalog() })
            break
          case 'catalog.exchange':
            peerCatalogs.set(req.params.from, req.params.catalog)
            // A computer that does not know the mode rungs would drop a provider whose row lists one (softEfforts.ts).
            sendFrame({ id: req.id, ok: true, result: { catalog: hostLinks.offers(req.params.from, PERSISTENT_FEATURE) ? visibleCatalog() : withoutModes(visibleCatalog()) } })
            break
          case 'doctor.get': {
            const live = registry.liveAppVersions()
            const report = Object.fromEntries(Object.entries(await runDoctor({ updates: req.params?.updates })).map(([id, row]) => [id, heldUpdates.withWaiting(id, withOlderThreads(row, live[id]))])) as Awaited<ReturnType<typeof runDoctor>>
            // Codex installed since the boot's read: its catalog rows and speed tiers are read again, as a boot would.
            if (noticeCodexFound(report.codex.found)) void codexAppeared()
            report.codex = codexRowOf(report.codex)
            const java = await javaDoctor()
            const { process, port, timings } = gateway.status()
            sendFrame({
              id: req.id,
              ok: true,
              result: {
                ...report,
                java,
                loop: currentLag(),
                inFlight: inFlightRequests(),
                gateway: { ...process, port, ...(timings && { timings }) },
                execBroker: execBroker.status(),
                addonHost: addonHost.status(),
                watches: watchStats(),
                watchFailures: watchFailures(),
                ...(folderReaderNow() ? { folderReader: folderReaderNow()! } : {}),
                appBridge: appBridgeDoctor(),
                operatorDoor: doctorDoor(doorNow()),
                servers: serversDoctor(serversHost.own()),
                ...doctorDataMove(),
                ...doctorStartFresh(),
                // What it holds for its peers is for a key that manages this host; a given computer reads only its own machine.
                identity: doctorIdentity(options.machine ?? null, identityNotice.current(), principal.kind === 'local' || (principal.caps.includes('admin') && !principal.caps.includes('device')) ? peerIdentities.all() : [])
              } satisfies DoctorGetResult
            })
            break
          }
          case 'doctor.profile':
            sendFrame({ id: req.id, ok: true, result: await profileHost(req.params) })
            break
          case 'providers.update': {
            const updated = await heldUpdates.update(req.params.provider, req.params.when)
            if (req.params.provider === 'codex') {
              await codexAppeared()
            }
            sendFrame({ id: req.id, ok: true, result: withOlderThreads(updated, registry.liveAppVersions()[req.params.provider]) })
            break
          }
          case 'providers.install': {
            const installed = await installProvider(req.params.provider)
            if (req.params.provider === 'codex') {
              await codexAppeared()
            }
            sendFrame({ id: req.id, ok: true, result: installed })
            break
          }
          case 'workspace.create':
            sendFrame({
              id: req.id,
              ok: true,
              result:
                req.params.kind === 'work'
                  ? await (work ?? (await workUp)).createWorkspace(req.params, workCaller(acting()))
                  : await registry.createWorkspace(requireWorkspacePath(req.params.path), req.params.name)
            })
            break
          case 'workspace.list':
            // the repo each checkout's origin names now, which a peer's Clone all clones from (remote/projectLinks.ts)
            await registry.listWorkspacesFresh()
            sendFrame({ id: req.id, ok: true, result: workspacesFor() })
            break
          case 'workspace.root':
            sendFrame({ id: req.id, ok: true, result: workRoot(store) })
            break
          case 'workspace.delete':
            await registry.deleteWorkspace(req.params.workspaceId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'workspace.icon': {
            const ws = registry.listWorkspaces().find((w) => w.id === req.params.workspaceId)
            sendFrame({
              id: req.id,
              ok: true,
              result: ws ? await workspaceIcon(ws.path) : { dataUrl: null, host: null }
            })
            break
          }
          case 'project.create': {
            const created = await registry.createProject(
              req.params.workspaceId,
              req.params.name,
              req.params.mode,
              { branch: req.params.branch, baseRef: req.params.baseRef }
            )
            sendFrame({ id: req.id, ok: true, result: created })
            void warmIdeaIndexes([{ id: created.id, cwd: created.cwd }])
            break
          }
          case 'project.list':
            sendFrame({ id: req.id, ok: true, result: registry.listProjects() })
            break
          case 'project.rename':
            if (!(await projectSettings.forward(req.params.projectId, req.method, req.params)))
              registry.renameProject(req.params.projectId, req.params.name)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'project.setAccounts':
            if (!(await projectSettings.forward(req.params.projectId, req.method, req.params)))
              registry.setProjectAccounts(req.params.projectId, req.params.pins)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'project.setStartOn':
            if (!(await projectSettings.forward(req.params.projectId, req.method, req.params)))
              registry.setProjectStartOn(req.params.projectId, req.params.startOn)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'workspace.setAccounts':
            registry.setWorkspaceAccounts(req.params.workspaceId, req.params.pins)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'project.setPreamble':
            if (!(await projectSettings.forward(req.params.projectId, req.method, req.params)))
              registry.setProjectPreamble(req.params.projectId, req.params.preamble, req.params.enabled)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'workspace.rename':
            // A linked workspace is renamed on its settings home first (projectSettingsSync.ts).
            await projectSettings.renameWorkspace(req.params.workspaceId, req.params.name)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          // A linked code workspace's preamble is written on its settings home first (projectSettingsSync.ts).
          case 'workspace.setPreamble':
            await projectSettings.setWorkspacePreamble(req.params.workspaceId, req.params.preamble, req.params.enabled)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          // A linked code workspace's design system is written on its settings home first, as its name is (projectSettingsSync.ts).
          case 'workspace.setDesignSystem': {
            const kept = req.params.designSystem === null ? null : cleanDesignSystem(req.params.designSystem)
            if (typeof kept === 'string') throw new Error(kept)
            await projectSettings.setWorkspaceDesignSystem(req.params.workspaceId, kept)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          // What the repo says of its own design system, for him to correct before he saves it. Writes nothing.
          case 'workspace.detectDesignSystem': {
            const ws = registry.listWorkspaces().find((w) => w.id === req.params.workspaceId)
            if (!ws) throw new Error(`unknown workspace: ${req.params.workspaceId}`)
            const served = visibleAddons(addonStore, ws.id).filter((row) => row.enabled).map((row) => row.name)
            sendFrame({ id: req.id, ok: true, result: detectDesignSystem(await repoFacts(ws.path, served)) })
            break
          }
          case 'catalog.link':
            registry.linkCatalog(req.params)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'project.ensureLinked':
            sendFrame({ id: req.id, ok: true, result: await ensureLinked(linkedCopies, req.params, { afar: principal.kind !== 'local' }) })
            break
          case 'project.cloneAll':
            sendFrame({ id: req.id, ok: true, result: await cloneAll(linkedCopies, req.params, { afar: principal.kind !== 'local' }) })
            readiness.forget()
            void checkouts.round()
            break
          case 'project.settings.get':
            sendFrame({ id: req.id, ok: true, result: registry.getProjectSettings(req.params.projectId) })
            break
          case 'project.settings.set':
            if (!(await projectSettings.forward(req.params.projectId, req.method, req.params)))
              registry.setProjectSettings(req.params.projectId, req.params.bundle)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.setMaster':
            registry.setMaster(req.params.sessionId, req.params.master)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.successorPlan': {
            const plan = successorPlan(registry.successorDeps(), req.params.sessionId)
            if (typeof plan === 'string') throw new Error(plan)
            sendFrame({ id: req.id, ok: true, result: plan })
            break
          }
          case 'reviewPins.list':
            if (req.params?.watch === false) {
              offReviewPins?.()
              offReviewPins = undefined
              sendFrame({ id: req.id, ok: true, result: null })
            } else {
              offReviewPins ??= reviewPins.onChange(() => emitPush({ push: 'review-pins-changed' }))
              sendFrame({ id: req.id, ok: true, result: reviewPins.list() })
            }
            break
          case 'app.resource': {
            const caller = callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: await (await resourceHost()).tool(caller, req.params.call) })
            break
          }
          case 'resources.made.list':
          case 'resources.made.change': {
            if (needClearRefusal(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null })) {
              throw new Error('Only your window can open or change Resources.')
            }
            const home = await resourceHost()
            const result = req.method === 'resources.made.list' ? await home.listOnce(req.params) : await home.change(req.params)
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'resources.board.open':
          case 'resources.board.edit':
          case 'resources.board.undo':
          case 'resources.board.versions':
          case 'resources.board.restore':
          case 'resources.board.make': {
            const at = { principal, desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null }
            const home = await resourceHost()
            // Every window that opened a board hears each change to any board it may open, from him or a thread.
            if (!needClearRefusal(principal, at)) offBoards ??= home.boards.onChange((p) => emitPush(p))
            sendFrame({ id: req.id, ok: true, result: await (await import('./work/resources/boardCalls')).boardCall(req, at, home) })
            break
          }
          // Picture sets: his window only, as Resources; their pictures reach it only as asset-scheme tokens.
          case 'resources.pictures.get':
          case 'resources.pictures.edit':
          case 'resources.pictures.new': {
            if (needClearRefusal(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null })) {
              throw new Error('Only your window can open or change Resources.')
            }
            const home = await resourceHost()
            let result
            if (req.method === 'resources.pictures.new') result = await home.newPictures(req.params.scope, req.params.title, req.params.ops)
            else if (req.method === 'resources.pictures.edit') result = await home.editPictures(req.params.id, req.params.ops)
            else {
              result = await home.pictures(req.params.id)
              if (req.params.watch) {
                watchedSets.add(req.params.id)
                offPictures ??= home.onPictures((id, rev) => {
                  if (watchedSets.has(id)) emitPush({ push: 'resources-pictures', id, rev })
                })
              }
            }
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'reviewPins.set':
            sendFrame({ id: req.id, ok: true, result: reviewPins.set(req.params) })
            break
          case 'reviews.list': {
            // Answered from what the host holds, and this socket is told only when its own answer moved (reviews/listCache.ts).
            if (req.params.watch && !reviewsWatcher) reviewsWatcher = reviewsLists.watch((p) => emitPush({ push: 'reviews-changed', ...p }))
            else if (req.params.watch === false && reviewsWatcher) {
              reviewsLists.unwatch(reviewsWatcher)
              reviewsWatcher = undefined
            }
            sendFrame({ id: req.id, ok: true, result: { reviews: reviewsLists.list(req.params, reviewsWatcher) } })
            break
          }
          case 'reviews.get':
            sendFrame({ id: req.id, ok: true, result: reviewsEngine.get(req.params.id) })
            break
          case 'reviews.history': {
            const kept = reviewStore.list({ scope: 'workspace', id: req.params.workspaceId, limit: req.params.limit ?? REVIEW_HISTORY_LIMIT })
            const history = reviewHistory(reviewsDeps, kept, req.params)
            // The Reviews page reads this again on `reviews-changed`, and the host holds no copy to compare: this
            // socket is told of the next burst whatever its list says (reviews/listCache.ts).
            reviewsLists.readWide(reviewsWatcher)
            sendFrame({ id: req.id, ok: true, result: history })
            break
          }
          case 'reviews.view': {
            const newest = (sessionId: string) => {
              const summary = reviewsEngine.list({ scope: 'thread', id: sessionId, limit: 1 })[0]
              return summary ? reviewsEngine.get(summary.id) : null
            }
            sendFrame({ id: req.id, ok: true, result: reviewView(reviewsDeps, req.params.sessionId, { newest }) })
            break
          }
          // What he asked for (askList.ts). His own window on this computer reads the list and presses on it: a
          // local socket must carry the window's mark, since a thread's shell can open the port too and would read
          // his words from every workspace. Another computer reads and merges only as one of his (the layout's
          // fence), over its registered link. No key presses, his phone's included, until the phone's plan.
          case 'askList.get': {
            const peer = peerCalls.environmentOf(connection) !== null
            if (principal.kind === 'local' ? askWindowRefusal(principal, { desktop: hasDesktop(), peer }) !== null : !layoutReader()) throw new Error(ASKS_REFUSED)
            if (req.params?.watch === false) {
              offAsks?.()
              offAsks = undefined
            } else if (req.params?.watch) offAsks ??= askBook.onChange((askList) => sendFrame({ push: 'askList', askList }))
            sendFrame({ id: req.id, ok: true, result: { askList: askBook.get() } })
            break
          }
          case 'askList.set': {
            const from = peerCalls.environmentOf(connection)
            if (from === null || !layoutReader()) throw new Error(ASKS_REFUSED)
            askBook.take(req.params.askList, peers.get(from)?.env.name ?? from)
            sendFrame({ id: req.id, ok: true, result: { askList: [] } })
            break
          }
          case 'askList.press': {
            const refusal = askWindowRefusal(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null })
            if (refusal) throw new Error(refusal)
            sendFrame({ id: req.id, ok: true, result: { askList: pressAsk(askBook, req.params) } })
            break
          }
          case 'app.noteAsks': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            const { sessionId: _session, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: await noteAsksFor(caller, args) })
            break
          }
          case 'reviews.skip': {
            // His press alone takes a seat out of one review (reviews/recipes.ts): a thread or a master never does.
            const refusal = recipePressRefusal(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null }) ?? reviewsEngine.skip(req.params.id, req.params.seat, req.params.skip)
            if (refusal) throw new Error(refusal.replace(/^refused: /, ''))
            sendFrame({ id: req.id, ok: true, result: reviewsEngine.get(req.params.id) })
            break
          }
          case 'session.markRead':
            registry.markRead(req.params.items)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.markUnread':
            registry.markUnread(req.params.sessionIds, true)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.server':
            registry.serversUsed(req.params.sessionId, [{ id: req.params.serverId, made: [] }])
            await seatServer(req.params.sessionId, req.params.serverId, req.params.title, false)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          // A master's run plan (runPlan/): reads for any key that reads; Start, a release and a go only as his press.
          case 'runPlan.get':
            sendFrame({ id: req.id, ok: true, result: runPlans.get(req.params.masterId, req.params.since) })
            break
          case 'runPlan.brief':
            sendFrame({ id: req.id, ok: true, result: runPlans.brief(req.params.masterId, req.params.itemId) })
            break
          case 'runPlan.start':
          case 'runPlan.release':
          case 'runPlan.hold':
          case 'runPlan.sendGo': {
            const press = hisPress(principal, { peer: peerCalls.environmentOf(connection) !== null, operator: localAt.operator }, req.method === 'runPlan.sendGo' ? 'A go with his message' : req.method === 'runPlan.start' ? 'Start' : req.method === 'runPlan.hold' ? 'Holding a round' : 'Starting a round')
            if ('refused' in press) throw new Error(press.refused)
            // Who pressed, in the app's log beside the plan's own (its `via`): his window, a key by its id, a copy's
            // owner key, or the operator's door (which, while root holds it open on the box, any local socket is).
            console.log(`[run-plan] ${req.method} by ${press.via} on ${'masterId' in req.params ? req.params.masterId : req.params.sessionId}`)
            if (req.method === 'runPlan.start') sendFrame({ id: req.id, ok: true, result: runPlans.start(req.params.masterId, req.params.rev, req.params.scope, press.via) })
            else if (req.method === 'runPlan.release') sendFrame({ id: req.id, ok: true, result: runPlans.release(req.params.masterId, req.params.rev, req.params.round, press.via) })
            else if (req.method === 'runPlan.hold') sendFrame({ id: req.id, ok: true, result: runPlans.hold(req.params.masterId, req.params.rev, req.params.round, req.params.on, press.via) })
            else {
              const target = registry.get(req.params.sessionId)
              if (!target?.isMaster) throw new Error('refused: a go goes with a message to a master')
              // Strict: his own words that open with "just go", nothing quoted, nothing forwarded (goWords).
              if (!goWords(req.params.text)) throw new Error(GO_WORDS_REFUSAL)
              // The plan he saw must be the plan that is, before anything is sent.
              runPlans.goCheck(target.id, req.params.rev)
              // The go is written as his row is stored (`runPlanGoSends`), never before: a send that fails leaves none.
              const mark = randomUUID()
              const pending: { sessionId: string; via: string; rev?: number; at: number; approved?: string[] } = { sessionId: target.id, via: press.via, at: Date.now(), ...(req.params.rev !== undefined ? { rev: req.params.rev } : {}) }
              runPlanGoSends.set(mark, pending)
              // A minute, no more: a message still waiting in a queue by then goes as a plain message.
              setTimeout(() => runPlanGoSends.delete(mark), GO_SEND_MS).unref?.()
              try {
                await registry.send(target.id, req.params.text, { attachments: req.params.attachments, by: userTextByOf(principal), goMark: mark })
              } catch (err) {
                runPlanGoSends.delete(mark)
                throw err
              }
              // `approved` is what the go started now; a message whose row has not landed yet has approved nothing.
              sendFrame({ id: req.id, ok: true, result: { approved: pending.approved ?? [] } })
            }
            break
          }
          case 'session.clearNeed': {
            // His press alone: nothing that can raise a need may hide one (needClear.ts).
            const refusal = needClearRefusal(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null })
            if (refusal) throw new Error(refusal)
            registry.clearNeed(req.params.items, req.params.undo)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'project.setBranch':
            await registry.setProjectBranch(
              req.params.projectId,
              req.params.branch,
              req.params.baseRef
            )
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'project.archive': {
            // The cleanup is this host's checkout: the home gets the flag alone.
            const { cleanup, ...flag } = req.params
            if (await projectSettings.forward(req.params.projectId, req.method, flag)) {
              if (req.params.archived && cleanup) await registry.cleanupProjectGit(req.params.projectId, cleanup)
            } else await registry.archiveProject(req.params.projectId, req.params.archived, cleanup)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'project.delete':
            await registry.deleteProject(req.params.projectId, req.params.cleanup)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'project.changes': {
            const project = registry.getProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: project ? await workingTreeChanges(project.cwd) : []
            })
            break
          }
          case 'project.diff': {
            const project = registry.getProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: project ? await fileDiff(project.cwd, req.params.path) : ''
            })
            break
          }
          case 'project.files': {
            const project = registry.getProject(req.params.projectId)
            sendFrame({ id: req.id, ok: true, result: project ? await listFiles(project.cwd) : [] })
            break
          }
          case 'file.read': {
            sendFrame({ id: req.id, ok: true, result: readAllowedFile(registry, req.params.path) })
            break
          }
          case 'fs.list':
            sendFrame({
              id: req.id,
              ok: true,
              result: fsList(mustProject(req.params.projectId).cwd, req.params.dir)
            })
            break
          case 'fs.read':
            sendFrame({
              id: req.id,
              ok: true,
              result: fsRead(mustProject(req.params.projectId).cwd, req.params.path)
            })
            break
          case 'fs.write':
            sendFrame({
              id: req.id,
              ok: true,
              result: fsWrite(
                mustProject(req.params.projectId).cwd,
                req.params.path,
                req.params.content
              )
            })
            break
          case 'fs.create':
            fsCreate(mustProject(req.params.projectId).cwd, req.params.path, req.params.kind)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'fs.rename':
            fsRename(mustProject(req.params.projectId).cwd, req.params.path, req.params.to)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'fs.delete':
            fsDelete(mustProject(req.params.projectId).cwd, req.params.path)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'fs.watch': {
            const { projectId, subscribe } = req.params
            if (subscribe && !fsWatches.has(projectId)) {
              const project = mustProject(projectId)
              fsWatches.set(
                projectId,
                subscribeFileEvents(projectId, project.cwd, (e) =>
                  emitPush({ push: 'file-event', ...e })
                )
              )
            } else if (!subscribe) {
              fsWatches.get(projectId)?.()
              fsWatches.delete(projectId)
            }
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'project.commit': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: await commit(project.cwd, req.params.message, req.params.paths)
            })
            break
          }
          case 'project.push': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: await push(project.cwd, req.params.targetBranch)
            })
            break
          }
          case 'project.log': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: {
                commits: await log(project.cwd, req.params.limit),
                ahead: await aheadCount(project.cwd)
              }
            })
            break
          }
          case 'project.branches': {
            const ws2 = registry.listWorkspaces().find((w) => w.id === req.params.workspaceId)
            if (!ws2) throw new Error(`unknown workspace: ${req.params.workspaceId}`)
            sendFrame({ id: req.id, ok: true, result: await branches(ws2.path) })
            break
          }
          case 'project.show': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: await showRef(project.cwd, req.params.path, req.params.ref)
            })
            break
          }
          case 'project.compare': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: await compare(project.cwd, req.params.target)
            })
            break
          }
          case 'project.mergeFrom': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: await mergeFrom(project.cwd, req.params.target, req.params.mode)
            })
            break
          }
          case 'project.mergeInto': {
            const project = mustProject(req.params.projectId)
            const merged = await mergeInto(project.cwd, req.params.target)
            // A build landing on the project's branch ticks the milestone
            // its thread works in the project plan.
            if (merged.ok) projectPlans.landed(project.id)
            sendFrame({ id: req.id, ok: true, result: merged })
            break
          }
          case 'project.blame': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: await blameRange(
                project.cwd,
                req.params.path,
                req.params.startLine,
                req.params.endLine
              )
            })
            break
          }
          case 'lsp.ensure': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: await ensureLsp(req.params.projectId, project.cwd, req.params.lang)
            })
            break
          }
          case 'lsp.status':
            sendFrame({ id: req.id, ok: true, result: await lspStatus() })
            break
          case 'idea.eula':
            sendFrame({ id: req.id, ok: true, result: await ideaEula() })
            break
          case 'idea.acceptEula':
            sendFrame({ id: req.id, ok: true, result: ideaAcceptEula() })
            warmAll() // acceptance unblocks the whole warm queue
            break
          case 'idea.checkUpdate':
            sendFrame({ id: req.id, ok: true, result: await ideaCheckUpdate() })
            break
          case 'dap.connect':
            sendFrame({ id: req.id, ok: true, result: await connectDap(req.params.port) })
            break
          case 'fim.complete': {
            const project = mustProject(req.params.projectId)
            sendFrame({
              id: req.id,
              ok: true,
              result: await fimComplete(
                project.cwd,
                req.params.path,
                req.params.prefix,
                req.params.suffix
              )
            })
            break
          }
          case 'rules.get': {
            const scoped = registry.getOrchestrationRules(req.params.workspaceId)
            sendFrame({
              id: req.id,
              ok: true,
              // rules: what applies here (override → global → defaults),
              // with the probed rows of this host and of every linked one
              // at their defaults (the page and spawn_agent read the same);
              // overridden: whether THIS scope has its own copy; home: the
              // host whose copy this one follows, when it is another.
              result: {
                rules: withProbedDefaults(
                  scoped ??
                    (req.params.workspaceId ? registry.getOrchestrationRules(null) : null) ??
                    DEFAULT_RULES,
                  peerCatalogs.probedRows()
                ),
                overridden: scoped !== null,
                home: rulesSync.homeFor(req.params.workspaceId)
              }
            })
            break
          }
          // The add-on registry and the skills store (storeRpc.ts): one copy, on the box.
          case 'addons.list':
          case 'addons.set':
          case 'addons.remove':
          case 'addons.tools':
          case 'skills.list':
          case 'skills.get':
          case 'skills.set':
          case 'skills.remove':
            sendFrame({ id: req.id, ok: true, result: await stores.handle(req, acting()) })
            break
          // Add-on grants (addons/addonGrants.ts): the params of a setFields carry values and are never logged.
          case 'addons.grant.list':
          case 'addons.grant.setFields':
          case 'addons.grant.clear':
          case 'addons.grant.refresh':
          case 'addons.grant.signIn':
          case 'addons.grant.cancel':
            sendFrame({ id: req.id, ok: true, result: await grantsRpc.handle(req.method, req.params) })
            break
          case 'rules.set':
            if (!(await rulesSync.forward(req.method, req.params.workspaceId, req.params.rules)))
              registry.setOrchestrationRules(req.params.workspaceId, req.params.rules)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          // His playbook page (playbook/pages.ts): read by any caller that reads; written by his press alone.
          case 'playbook.get': {
            const page = registry.getPlaybook(req.params.workspaceId)
            sendFrame({ id: req.id, ok: true, result: { page, overridden: page !== null, home: rulesSync.homeFor(req.params.workspaceId, 'playbook.get') } })
            break
          }
          case 'playbook.facts':
            sendFrame({ id: req.id, ok: true, result: { facts: registry.playbookFacts(req.params) } })
            break
          case 'playbook.suggestions.list':
          case 'playbook.suggestions.accept':
          case 'playbook.suggestions.dismiss': {
            const result = await playbookSuggestions.handle(req, principal, {
              desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null
            }, rulesSync)
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'playbook.set':
          case 'playbook.addLine':
            // His press alone; the box holds the one copy (playbook/write.ts).
            sendFrame({ id: req.id, ok: true, result: await writePlaybook(req, principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null }, { registry, rulesSync }) })
            break
          case 'defaults.get':
            sendFrame({ id: req.id, ok: true, result: defaultsScope(req.params.workspaceId) })
            break
          case 'defaults.list':
            sendFrame({
              id: req.id,
              ok: true,
              result: Object.fromEntries([null, ...req.params.workspaceIds].map((id) => [id ?? '', defaultsScope(id)]))
            })
            break
          case 'defaults.set':
            if (!(await rulesSync.forward(req.method, req.params.workspaceId, req.params.defaults)))
              registry.setThreadDefaults(req.params.workspaceId, req.params.defaults)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'plans.get': {
            const scoped = registry.getPlanSettings(req.params.projectId)
            const home = rulesSync.homeFor(req.params.projectId, req.method)
            sendFrame({
              id: req.id,
              ok: true,
              result: {
                settings:
                  scoped ??
                  (req.params.projectId ? registry.getPlanSettings(null) : null) ??
                  DEFAULT_PLAN_SETTINGS,
                overridden: scoped !== null,
                ...(home ? { home } : {})
              } satisfies PlanState
            })
            break
          }
          case 'plans.set': {
            const { projectId, settings } = req.params
            const forwarded = projectId === null
              ? await rulesSync.forward(req.method, null, settings)
              : await projectSettings.forward(projectId, req.method, req.params)
            if (!forwarded) registry.setPlanSettings(projectId, settings)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'hosts.get': {
            // Only the home (the box) knows the other computers: a follower asks it, and keeps the answer.
            const link = rulesSync.homeLink(req.method)
            const asked = link ? await link.request<HostsState>('hosts.get', {}).catch(() => null) : null
            if (asked) {
              homeComputers = asked.computers
              homeDefaultOrder = asked.defaultOrder ?? []
            }
            const scoped = registry.getHostSettings()
            const home = rulesSync.homeFor(null, req.method)
            sendFrame({
              id: req.id,
              ok: true,
              result: {
                settings: scoped ?? NO_HOST_SETTINGS,
                overridden: scoped !== null,
                computers: home ? homeComputers : computersHere(),
                // The order the app uses while he has set none, so the row never shows another one.
                defaultOrder: home ? homeDefaultOrder : defaultOrder(hostsTable.answer().hosts),
                ...(home ? { home } : {})
              } satisfies HostsState
            })
            break
          }
          case 'hosts.set':
            if (!(await rulesSync.forward(req.method, null, req.params.settings))) registry.setHostSettings(req.params.settings)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'reviewRecipes.get':
            sendFrame({
              id: req.id,
              ok: true,
              result: bookState(registry.getReviewBook(), rulesSync.homeFor(null, req.method), recipePressRefusal(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null }) === null)
            })
            break
          case 'reviewRecipes.set': {
            // His press alone, and a book that can run: a thread or a master reads recipes and names one (reviews/recipes.ts).
            const stored = registry.getReviewBook()
            const refusal = recipePressRefusal(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null }) ?? bookRefusal(req.params.book) ?? staleRefusal(stored, req.params.book)
            if (refusal) throw new Error(refusal)
            // The home checks the revision again and moves it on; a follower takes the home's answer back.
            if (!(await rulesSync.forward(req.method, null, req.params.book))) registry.setReviewBook(nextRevision(stored, req.params.book))
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'session.start':
            sendFrame({ id: req.id, ok: true, result: { started: await registry.startQueued(req.params.sessionId) } })
            break
          case 'plan.implement': {
            const { sessionId, ...opts } = req.params
            // A build a key starts holds to the key's ceiling, its default included.
            const ceiling = principal.kind === 'remote' || bare() ? accessCeiling(actingCaps(principal)) : undefined
            sendFrame({ id: req.id, ok: true, result: await registry.implementPlan(sessionId, { ...opts, ...(ceiling ? { ceiling } : {}) }) })
            break
          }
          case 'turnpass.get':
            sendFrame({
              id: req.id,
              ok: true,
              result: req.params.projectId
                ? registry.getProjectTurnPass(req.params.projectId)
                : registry.getTurnPass(req.params.workspaceId)
            })
            break
          case 'turnpass.set':
            if (!req.params.projectId) registry.setTurnPass(req.params.workspaceId, req.params.pass)
            else if (!(await projectSettings.forward(req.params.projectId, req.method, req.params)))
              registry.setProjectTurnPass(req.params.projectId, req.params.pass)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'build.get':
            sendFrame({
              id: req.id,
              ok: true,
              result: req.params.projectId
                ? registry.getProjectBuild(req.params.projectId)
                : registry.getBuild(req.params.workspaceId)
            })
            break
          case 'build.set':
            if (!req.params.projectId) registry.setBuild(req.params.workspaceId, req.params.config)
            else if (!(await projectSettings.forward(req.params.projectId, req.method, req.params)))
              registry.setProjectBuild(req.params.projectId, req.params.config)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'build.effective': {
            const project = registry.getProject(req.params.projectId)
            if (!project) throw new Error(`unknown project: ${req.params.projectId}`)
            // Detection for another branch looks at a checkout that holds it;
            // an unheld branch is only materialized when a build runs.
            const holder = req.params.branch
              ? (await buildTargets(project)).find((t) => t.branch === req.params.branch)?.cwd
              : null
            sendFrame({
              id: req.id,
              ok: true,
              result: await registry.effectiveBuild(project.id, holder ?? undefined)
            })
            break
          }
          case 'build.targets': {
            const project = registry.getProject(req.params.projectId)
            if (!project) throw new Error(`unknown project: ${req.params.projectId}`)
            sendFrame({ id: req.id, ok: true, result: await buildTargets(project) })
            break
          }
          case 'build.remote': {
            const project = registry.getProject(req.params.projectId)
            if (!project) throw new Error(`unknown project: ${req.params.projectId}`)
            sendFrame({ id: req.id, ok: true, result: await remoteStatus(project, req.params.branch) })
            break
          }
          case 'build.pull': {
            const project = registry.getProject(req.params.projectId)
            if (!project) throw new Error(`unknown project: ${req.params.projectId}`)
            const branch = req.params.branch ?? project.branch ?? ''
            sendFrame({
              id: req.id,
              ok: true,
              result: await pullBranch(project, req.params.branch, (p) =>
                emitPush({ push: 'sync', projectId: project.id, branch, ...p })
              )
            })
            break
          }
          case 'devServer.targets':
            sendFrame({ id: req.id, ok: true, result: await devRuns.targets(req.params.projectId) })
            break
          case 'devServer.runs':
            sendFrame({ id: req.id, ok: true, result: { runs: devRuns.running() } })
            break
          case 'devServer.start':
            sendFrame({
              id: req.id,
              ok: true,
              result: await devRuns.startFor(req.params.projectId, req.params.targetId, req.params.sessionId ?? null, { replace: req.params.replace, another: req.params.another })
            })
            break
          case 'devServer.stop':
            sendFrame({ id: req.id, ok: true, result: { run: await devRuns.stop(req.params.runId) } })
            break
          case 'devServer.restart':
            sendFrame({ id: req.id, ok: true, result: { run: await devRuns.restart(req.params.runId) } })
            break
          case 'devServer.log':
            sendFrame({ id: req.id, ok: true, result: devRuns.history(req.params.runId) })
            break
          case 'devServer.portLog':
            sendFrame({ id: req.id, ok: true, result: await portLogs.read(req.params.resourceId, req.params.from) })
            break
          case 'build.detect':
            sendFrame({ id: req.id, ok: true, result: await detectBuild(req.params.path) })
            break
          case 'build.run': {
            const project = registry.getProject(req.params.projectId)
            if (!project) throw new Error(`unknown project: ${req.params.projectId}`)
            if (builder.isRunning(project.id)) throw new Error('a build is already running')
            const where = await resolveBuildDir(project, req.params.branch)
            const build = await registry.effectiveBuild(project.id, where.cwd)
            if (!build) throw new Error('no build command configured')
            sendFrame({
              id: req.id,
              ok: true,
              result: await builder.run(project.id, where.cwd, build, where.branch)
            })
            break
          }
          case 'build.cancel':
            builder.cancel(req.params.projectId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'build.status':
            sendFrame({ id: req.id, ok: true, result: builder.status(req.params.projectId) })
            break
          case 'review.get': {
            const projectId = req.params.projectId
            const home = rulesSync.homeFor(projectId, req.method)
            sendFrame({
              id: req.id,
              ok: true,
              result: {
                override: projectId ? registry.getReviewSettings(projectId) : null,
                global: registry.getReviewSettings(null),
                ...registry.effectiveReview(projectId),
                ...(home ? { home } : {})
              } satisfies ReviewState
            })
            break
          }
          case 'review.set': {
            const { projectId, settings } = req.params
            const forwarded = projectId === null
              ? await rulesSync.forward(req.method, null, settings)
              : await projectSettings.forward(projectId, req.method, req.params)
            if (!forwarded) registry.setReviewSettings(projectId, settings)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'appshots.get':
            sendFrame({ id: req.id, ok: true, result: registry.getAppshotSettings() })
            break
          case 'appshots.set':
            registry.setAppshotSettings(req.params.settings)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'commands.list':
            sendFrame({
              id: req.id,
              ok: true,
              result: await listCommands(req.params.provider, req.params.cwd)
            })
            break
          case 'attachment.save':
            sendFrame({
              id: req.id,
              ok: true,
              result: await saveAttachment(req.params.name, req.params.dataBase64)
            })
            break
          case 'attachment.read':
            sendFrame({
              id: req.id,
              ok: true,
              // The desktop's own socket reads any path (fs.* is unfenced for it too);
              // a remote caller passed fenceRequest and meets the roots again here.
              result: await readAttachment(req.params.path, principal.kind === 'local' ? null : remoteRoots())
            })
            break
          case 'session.create': {
            // His limit on a run plan is his press at a thread's birth too, as it is below (`session.setThreadRules`).
            if (req.params.threadRules?.standing?.askPlan !== undefined) {
              const press = hisPress(principal, { peer: peerCalls.environmentOf(connection) !== null, operator: localAt.operator }, 'Whether a run plan waits for him')
              if ('refused' in press) throw new Error(press.refused)
            }
            if (workAdmissionFor(req.params, id => registry.rowOf(id)))
              (work ?? (await workUp)).admitSession(req.params, workCaller(acting()))
            // A key that may not approve may not hold full access, asked or by default (capabilities.ts requiredCapability).
            const ceiling = principal.kind === 'remote' || bare() ? accessCeiling(actingCaps(principal)) : undefined
            // A window's draft may fold its first send's steps into the create (createSteps.ts): run here, each as its own request.
            let itemsFailed: ItemFailed[] = []
            let sendError: string | undefined
            const steps = hasCreateSteps(req.params)
            const before = steps
              ? async (created: SessionMeta): Promise<void> => {
                  ;({ itemsFailed, sendError } = await runCreateSteps(created.id, req.params, runStep, () => `${req.id}~step${++stepSeq}`))
                }
              : undefined
            const session = await registry.createSession(req.params, userTextByOf(acting()), { ceiling, before })
            const result: CreateSessionReply = {
              ...session,
              ...(itemsFailed.length ? { itemsFailed } : {}),
              ...(sendError !== undefined ? { sendError } : {})
            }
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'stall.report':
            reportRendererStall(req.params.line)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.list': {
            const ids = req.params?.ids
            const opts = ids ? { ids } : { archived: req.params?.archived ?? false, projectId: req.params?.projectId, scope: req.params?.scope }
            // The remote profile pages the raw rows first and decorates the
            // page alone: a 3,000-thread host once decorated every row to
            // answer a 60-row page. Skip listRaw's createdAt sort because
            // sessionPage orders by (bucket, updatedAt, id).
            // Threads by id go a page at a time to every window: 200 of the largest families are 5,000 rows.
            const paged = profile === 'remote' || !!ids
            const sessions = paged ? registry.listRaw({ ...opts, sort: false }) : registry.list(opts)
            if (!firstListMarked && !ids) {
              firstListMarked = true
              bootMark('first-session-list', `${sessions.length} sessions`)
            }
            // This app's own window loaded, connected and was answered: a code-only update on trial is good (codeChoice.ts).
            if (principal.kind === 'local' && profile !== 'remote') codeUpdates.windowAnswered()
            let result: SessionMeta[] | SessionPage
            if (paged) {
              const page = sessionPage(sessions, req.params?.cursor)
              result = { ...page, sessions: registry.decorateAll(page.sessions) }
            } else result = sessions
            const frame = timed('session.list stringify', () =>
              JSON.stringify({ id: req.id, ok: true, result } satisfies ServerFrame)
            )
            // This answer goes out by its own send, not `sendFrame`: it carries every thread's meta, so the coalescer
            // forgets what its pushes last said here too (wire.ts `forgetSent`).
            coalescer.forgetSent()
            if (ws.readyState === ws.OPEN) ws.send(frame)
            break
          }
          case 'session.changes': {
            const changes = listChanges.since(req.params.afterSeq, req.params.generation)
            if (changes.reset) {
              const result: SessionChanges = { reset: true, seq: changes.seq, generation: changes.generation }
              sendFrame({ id: req.id, ok: true, result })
              break
            }
            const sessions: SessionMeta[] = []
            const removed = [...changes.removed]
            for (const id of changes.changed) {
              const meta = registry.get(id)
              if (meta) sessions.push(meta)
              else removed.push(id)
            }
            const result: SessionChanges = { reset: false, seq: changes.seq, generation: changes.generation, sessions, removed }
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'session.events': {
            // The listener goes on before the read (the client drops a seq
            // it already folded); an id this host does not show is refused.
            const result = await sessionEvents(registry, req.params, profile, () => subscribeSocket(req.params.sessionId))
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'session.rowBody': {
            const row = registry.eventAt(req.params.sessionId, req.params.seq)
            if (row) sendFrame({ id: req.id, ok: true, result: { row } })
            else sendFrame({ id: req.id, ok: false, error: `no row ${req.params.seq} in session ${req.params.sessionId}` })
            break
          }
          case 'session.send': {
            registry.setQuietAway(req.params.sessionId, req.params.quietAway)
            await registry.send(req.params.sessionId, req.params.text, {
              provider: req.params.provider,
              model: req.params.model,
              reasoning: req.params.reasoning,
              attachments: req.params.attachments,
              newPass: req.params.newPass,
              ask: req.params.ask,
              by: userTextByOf(acting())
            })
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'session.forward':
            sendFrame({
              id: req.id,
              ok: true,
              result: await forwardMessage(
                { registry, environmentId, hostName: hostNameOf, farRef: (target, envId, sessionId) => crossHostAgents.refFor(target, envId, sessionId) },
                req.params,
                userTextByOf(acting())
              )
            })
            break
          case 'session.forwardFiles':
            sendFrame({ id: req.id, ok: true, result: forwardFilesLeft({ registry, environmentId }, req.params, userTextByOf(acting())) })
            break
          case 'session.alsoSend':
            sendFrame({ id: req.id, ok: true, result: await deliverToMaster(registry, req.params.sessionId, req.params.text, userTextByOf(acting())) })
            break
          case 'harness.warm': {
            if (req.params?.retire) retireWarmPools()
            sendFrame({ id: req.id, ok: true, result: warmStatuses() })
            break
          }
          case 'session.preconnect': {
            const p = req.params
            sendFrame({ id: req.id, ok: true, result: 'draft' in p ? registry.preconnectDraft(p.draft) : registry.preconnectIdle(p.sessionId, { boot: p.boot }) })
            break
          }
          case 'session.focus':
            // A window of this machine's own app with a thread in front: where a Work interrupt's toast shows (notifier `present`).
            if (principal.kind === 'local' && req.params.sessionId) deskFocus.add(connection)
            else deskFocus.delete(connection)
            focus.set(connection, req.params.sessionId)
            focus.setShown(connection, req.params.shown ?? null)
            // His desktop's timezone, for a time the host writes into text (zone.ts): from this machine's own window,
            // or his paired desktop's key (admin, and no device's), never from any key that may merely operate.
            if (req.params.zone && (principal.kind === 'local' ? !bare() : principal.caps.includes('admin') && !principal.caps.includes('device'))) sayZone(store, req.params.zone)
            // Threads still waiting for the boot's resume: the ones he looks at come back first (resumeAfterBoot.ts).
            bootResumer.prefer([req.params.sessionId, req.params.shown].filter((id): id is string => !!id))
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.interrupt':
            // Its Mac work first: the calls out on the Mac and its jobs end, what a pause held is refused.
            macTools.pause.stop(req.params.sessionId)
            // A computer call in flight is cancelled; the next call of the turn runs as usual.
            computer?.sessions.cancel(req.params.sessionId, 'interrupt')
            // A box thread's computer calls waiting their turn answer cancelled (the one out on its Mac went with the Mac work above).
            computerBridge?.cancel(req.params.sessionId)
            if (req.params.subtree) await registry.stopSubtree(req.params.sessionId, { person: true })
            else await registry.stopRun(req.params.sessionId, { person: true })
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.pause':
            await registry.pauseRun(req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.resume':
            // A stopped thread (its harness gone) gets a fresh one on its
            // transcript; a paused tree continues as before.
            if (registry.get(req.params.sessionId)?.status === 'stopped') {
              // A refusal is his to hear, never answered as done.
              const refused = registry.restartRefusal(req.params.sessionId)
              if (refused) throw new Error(refused)
              // His Resume is a turn he permits: a Stop of his before it stands no more (R4-S2).
              registry.permitAfterStop(req.params.sessionId)
              await registry.resumeStopped(req.params.sessionId)
            } else {
              await registry.resumePausedRun(req.params.sessionId)
            }
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.markStatus': {
            // A proof's seam only (scripts/e2e-mac-bridge.ts): a status without a harness, on an isolated instance.
            if (process.env.TEMP_CODE_E2E_STATUS !== '1' || !process.env.TEMP_CODE_USER_DATA)
              throw new Error('session.markStatus is a proof seam (TEMP_CODE_E2E_STATUS=1 on an isolated instance)')
            registry.markStatusForProof(req.params.sessionId, req.params.status)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'session.proofShellCall': {
            // A proof's seam only (scripts/e2e-port-forward.ts): a shell call's rows on an isolated instance.
            if (process.env.TEMP_CODE_E2E_STATUS !== '1' || !process.env.TEMP_CODE_USER_DATA)
              throw new Error('session.proofShellCall is a proof seam (TEMP_CODE_E2E_STATUS=1 on an isolated instance)')
            const { sessionId, callId, command, output } = req.params
            if (!registry.get(sessionId)) throw new Error(`unknown session: ${sessionId}`)
            registry.append(sessionId, { type: 'tool-call', callId, name: 'Bash', input: { command } })
            registry.append(sessionId, { type: 'tool-result', callId, output, isError: false })
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'session.continueAllErrors':
            sendFrame({ id: req.id, ok: true, result: await registry.continueAllErrors({ owner: writtenByOwner(userTextByOf(acting())) }) })
            break
          case 'session.pauseAllRunning':
            sendFrame({ id: req.id, ok: true, result: await registry.pauseAllRunning() })
            break
          case 'session.resumeAllPaused':
            sendFrame({ id: req.id, ok: true, result: await registry.resumeAllPaused() })
            break
          case 'session.batch':
            sendFrame({
              id: req.id,
              ok: true,
              // An older client's `cleanup` is ignored: a batch archive never deletes anything (I R15); resources
              // are removed only from a thread's Resources, by name.
              result: await registry.batch(req.params.action, req.params.ids, {
                // His own press of the limits strip starts the night's count of host resumes over, as his Continue does.
                owner: writtenByOwner(userTextByOf(acting()))
              })
            })
            break
          case 'session.subscribe':
            subscribeSocket(req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.unsubscribe':
            unsubs.get(req.params.sessionId)?.()
            unsubs.delete(req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.rename':
            await registry.rename(req.params.sessionId, req.params.title)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.setThreadRules': {
            // His limit on a run plan is set and lifted by his own press alone, as Start is (hisPress.ts).
            const limit = req.params.threadRules?.standing?.askPlan
            if (limit !== undefined && limit !== registry.get(req.params.sessionId)?.threadRules?.standing?.askPlan) {
              const press = hisPress(principal, { peer: peerCalls.environmentOf(connection) !== null, operator: localAt.operator }, 'Whether a run plan waits for him')
              if ('refused' in press) throw new Error(press.refused)
            }
            await registry.setThreadRules(req.params.sessionId, req.params.threadRules)
            // A recipe or a review bar may have moved under a run plan: each plan is looked at now (runner.ts `sync`).
            for (const id of runPlans.store.masters()) void runPlans.touch(id)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'session.notes.get': {
            if (!registry.get(req.params.sessionId)) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({ id: req.id, ok: true, result: registry.notes.read(req.params.sessionId) })
            break
          }
          case 'session.notes.set': {
            if (!registry.get(req.params.sessionId)) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({ id: req.id, ok: true, result: registry.notes.write(req.params.sessionId, req.params.text) })
            break
          }
          case 'app.skillList':
          case 'app.skillWrite':
          case 'app.skillRemove': {
            // The bridge's skill tools (Codex, Muse): the same body as Claude's in-process ones.
            const { sessionId, ...args } = req.params
            const caller = registry.get(sessionId)
            if (!caller) throw new Error(`unknown session: ${sessionId}`)
            const result =
              req.method === 'app.skillList'
                ? await skillList(skillToolDeps, caller)
                : req.method === 'app.skillWrite'
                  ? await skillWrite(skillToolDeps, caller, args as Parameters<typeof skillWrite>[2])
                  : await skillRemove(skillToolDeps, caller, args as Parameters<typeof skillRemove>[2])
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'eta.summaries':
            sendFrame({ id: req.id, ok: true, result: etas.summaries(req.params.sessionIds) })
            break
          case 'eta.get': {
            const meta = registry.get(req.params.sessionId)
            // A batch's thread at rest has no time: how its times went stands in its place.
            const past = meta ? await etas.pastOf(meta) : null
            sendFrame({ id: req.id, ok: true, result: { eta: meta ? etas.eta(meta) : null, ...(past ? { past } : {}) } })
            break
          }
          case 'eta.board': {
            // A batch is a master's, or (asked by the master's own host over a link) the threads here that carry its id.
            if (!registry.get(req.params.masterId)?.isMaster && !registry.batchChildren(req.params.masterId).length) {
              sendFrame({ id: req.id, ok: true, result: { threads: {}, batch: { coming: [] }, states: {} } })
              break
            }
            const board = etas.board(req.params.masterId)
            const threads: Record<string, ThreadEta> = {}
            for (const [id, eta] of board.threads) if (eta) threads[id] = eta
            // Each thread's state with its time: the host that runs the batch may hold an older record of it.
            sendFrame({ id: req.id, ok: true, result: { threads, batch: board.batch, states: etas.states(req.params.masterId) } })
            break
          }
          case 'eta.usual':
            sendFrame({ id: req.id, ok: true, result: { usual: etas.usual(req.params.kind) } })
            break
          case 'eta.report':
            sendFrame({ id: req.id, ok: true, result: { reports: etas.report() } })
            break
          case 'app.planThreads': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            const { sessionId: _s, ...planArgs } = req.params
            sendFrame({ id: req.id, ok: true, result: await planThreadsTool(caller, planArgs) })
            break
          }
          case 'app.askUser': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({ id: req.id, ok: true, result: await appAskUser(registry, caller, req.params) })
            break
          }
          case 'app.askCancel': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({ id: req.id, ok: true, result: appAskCancel(caller, req.params) })
            break
          }
          case 'app.noteDecision': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({ id: req.id, ok: true, result: appNoteDecision(registry, caller, req.params) })
            break
          }
          case 'app.postStatus': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({ id: req.id, ok: true, result: appPostStatus(registry, caller, req.params) })
            break
          }
          case 'app.updateNotes': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({ id: req.id, ok: true, result: appUpdateNotes(registry, caller, req.params) })
            break
          }
          case 'session.archive':
            // Old clients can still send removeResources. Only Resources removes anything.
            sendFrame({ id: req.id, ok: true, result: await registry.archiveRequest(req.params) })
            break
          case 'resources.list':
            sendFrame({ id: req.id, ok: true, result: { resources: resources.list(resources.ownerOf(req.params.sessionId), req.params.includeRemoved ?? false) } })
            break
          case 'admission.get':
            sendFrame({ id: req.id, ok: true, result: admission.state() })
            break
          case 'admission.set':
            sendFrame({ id: req.id, ok: true, result: admission.set(req.params.cap) })
            break
          case 'drain.settings':
            sendFrame({ id: req.id, ok: true, result: drainSettings() })
            break
          case 'drain.settings.set':
            if (req.params.windowMinutes !== undefined) store.setSetting(DRAIN_WINDOW_SETTING, String(req.params.windowMinutes * 60))
            if (req.params.ceilingMinutes !== undefined) store.setSetting(DRAIN_CEILING_SETTING, String(req.params.ceilingMinutes))
            sendFrame({ id: req.id, ok: true, result: drainSettings() })
            break
          case 'host.drainNow':
            sendFrame({ id: req.id, ok: true, result: { ok: updateDrain.goNow('his Restart now') } })
            break
          case 'away.history':
            sendFrame({ id: req.id, ok: true, result: await awayHistory(req.params.before) })
            break
          case 'away.get':
            // A fenced caller is told only of the workspaces whose folders it may name.
            sendFrame({ id: req.id, ok: true, result: req.params?.places ? { ...away.get(), places: placesOf(awayPlaces, (row) => mayNamePath(row.path)) } : away.get() })
            break
          case 'away.set':
            sendFrame({ id: req.id, ok: true, result: { state: away.set(req.params) } })
            break
          case 'antigravity.accounts':
            sendFrame({ id: req.id, ok: true, result: await agySignIn.accounts() })
            break
          case 'antigravity.signIn.start':
            sendFrame({ id: req.id, ok: true, result: await agySignIn.start(req.params) })
            break
          case 'antigravity.signIn.code':
            sendFrame({ id: req.id, ok: true, result: await agySignIn.code(req.params) })
            break
          case 'antigravity.signIn.cancel':
            await agySignIn.cancel(req.params.loginId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'antigravity.signOut':
            await agySignIn.signOut(req.params.slot)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'antigravity.account.set':
            sendFrame({ id: req.id, ok: true, result: agySignIn.edit(req.params) })
            break
          case 'ui.open': {
            const opener = uiOpener.current
            if (!opener) throw new Error('This computer has no window to open it in.')
            if (req.params.thread) opener.thread(req.params.thread.id, req.params.thread.host)
            else {
              // A file opens from afar only where a copy put it, never by any path on his screen.
              const path = req.params.received ? receivedCopies.openable(req.params.received) : null
              if (!path) throw new Error('Only a file in Docket/Received opens from another computer.')
              opener.file(path)
            }
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'copy.read':
            sendFrame({ id: req.id, ok: true, result: await readPiece(req.params.path, req.params.offset, req.params.length) })
            break
          case 'copy.piece': {
            const hold = copyHeldHere({ remote: principal.kind === 'remote', relayed: principal.kind === 'remote' && !!principal.via, here: hereTarget() })
            const from = principal.kind === 'remote' ? (principal.provedEnv ?? null) : null
            sendFrame({ id: req.id, ok: true, result: receivedCopies.piece(req.params, { hold, from }) })
            break
          }
          case 'copy.held':
            sendFrame({ id: req.id, ok: true, result: receivedCopies.held() })
            break
          case 'copy.decide':
            sendFrame({ id: req.id, ok: true, result: receivedCopies.decide(req.params.copy, req.params.keep) })
            break
          case 'antigravity.path':
            sendFrame({ id: req.id, ok: true, result: await agyPathState(store.getSetting('antigravity.binaryPath')) })
            break
          case 'antigravity.path.set':
            store.setSetting('antigravity.binaryPath', req.params.path?.trim() || null)
            // The lookup is cached: read the setting again, then look for agy anew.
            configureAgyPath(() => store.getSetting('antigravity.binaryPath'))
            sendFrame({ id: req.id, ok: true, result: await agyPathState(store.getSetting('antigravity.binaryPath')) })
            break
          case 'keeper.get':
            sendFrame({ id: req.id, ok: true, result: options.keeper?.state(keeperSetting()) ?? { offered: false, on: false } })
            break
          case 'keeper.set': {
            if (!options.keeper?.state(false).offered) throw new Error('This computer cannot keep Docket running.')
            // Carried out first: a launchctl that fails leaves the setting as it was.
            const state = options.keeper.apply(req.params.on)
            store.setSetting(KEEPER_KEY, req.params.on ? '1' : '0')
            readiness.forget()
            sendFrame({ id: req.id, ok: true, result: state })
            break
          }
          case 'updates.idle.get':
            sendFrame({ id: req.id, ok: true, result: updateIdle?.state() ?? { offered: false, on: false } })
            break
          case 'updates.idle.set': {
            if (!updateIdle?.state().offered) throw new Error('This computer cannot update itself.')
            store.setSetting(UPDATE_IDLE_KEY, req.params.on ? '1' : '0')
            hostFacts.docketMoved()
            sendFrame({ id: req.id, ok: true, result: updateIdle.state() })
            break
          }
          case 'host.update':
            sendFrame({ id: req.id, ok: true, result: { outcome: updateIdle ? await updateIdle.update(req.params.when) : 'unavailable' } })
            break
          case 'host.restart':
            if (!updateIdle?.state().offered) throw new Error('This computer cannot restart Docket from afar.')
            updateIdle.restart()
            sendFrame({ id: req.id, ok: true, result: { ok: true } })
            break
          case 'host.readiness':
            sendFrame({ id: req.id, ok: true, result: await readiness.read() })
            break
          case 'host.tools.install':
            sendFrame({ id: req.id, ok: true, result: await hostTools.install(req.params.tool) })
            break
          case 'host.gh.login': {
            const op = req.params.op ?? 'start'
            const result = op === 'start' ? await hostTools.start() : op === 'cancel' ? hostTools.cancel() : hostTools.read()
            // Signed in or not, Ready for work reads gh again.
            if (result.state !== 'waiting') readiness.forget()
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'workspaceLayout.get':
            if (principal.kind === 'local' && principal.thread === undefined && layoutAccess() === 'pending') {
              const state = given?.state()
              if (!state || !given?.isBox(state.box.envId)) throw new Error(LAYOUT_REFUSED)
              sendFrame({ id: req.id, ok: true, result: layoutBook.readCached(state.box.envId, state.generation) })
              break
            }
            if (!layoutReader()) throw new Error(LAYOUT_REFUSED)
            sendFrame({ id: req.id, ok: true, result: layoutBook.read() })
            break
          case 'workspaceLayout.set':
            if (!layoutReader()) throw new Error(LAYOUT_REFUSED)
            layoutBook.write(callerSeen(principal, connection, true).caller, req.params.workspaceLayout)
            sendFrame({ id: req.id, ok: true, result: layoutBook.read() })
            break
          case 'appearance.get':
            sendFrame({ id: req.id, ok: true, result: { appearance: appearanceBook.get() } })
            break
          case 'appearance.set': {
            // A computer's link writes only as the giver or one of his own; a given or managed one follows.
            const writer = principal.kind === 'remote' ? peerCalls.environmentOf(connection) : null
            const kind = writer ? kindHere(writer)?.kind : null
            if (kind && !writesAppearance(kind)) throw new Error(APPEARANCE_REFUSAL)
            appearanceBook.take(req.params.appearance)
            sendFrame({ id: req.id, ok: true, result: { appearance: appearanceBook.get() } })
            break
          }
          case 'away.apply': {
            const applied = away.apply(req.params.state)
            sendFrame({ id: req.id, ok: true, result: { state: away.get().state, applied } })
            break
          }
          case 'resources.listAll':
            sendFrame({ id: req.id, ok: true, result: { resources: resources.listAll(req.params ?? {}) } })
            break
          case 'resources.remove':
            sendFrame({ id: req.id, ok: true, result: { results: await resources.remove(req.params.sessionId, req.params.ids) } })
            break
          case 'session.delete':
            await registry.delete(req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.restart':
            await registry.restart(req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.reroute':
            sendFrame({ id: req.id, ok: true, result: await registry.reroute(req.params.sessionId, req.params.account) })
            break
          case 'session.continue': {
            const { sessionId, provider, model, reasoning, compact } = req.params
            await registry.continueByHim(sessionId, { owner: writtenByOwner(userTextByOf(acting())) }, provider || model || reasoning ? { provider, model, reasoning } : undefined, compact === true)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          }
          case 'session.approve':
            // An add-on's card is allowed only by a person with admin (addons.ts).
            assertMayAnswer(registry.pendingApprovalTool(req.params.sessionId, req.params.requestId), req.params.allow, approverOf(acting()))
            await registry.approve(req.params.sessionId, req.params.requestId, req.params.allow)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.setGoal':
            await registry.setGoal(req.params.sessionId, req.params.condition)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.clearGoal':
            await registry.clearGoal(req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.compact':
            await registry.compact(req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.killBackground':
            await registry.killBackground(req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.stopTask':
            await registry.stopTask(req.params.sessionId, req.params.taskId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.taskLog':
            sendFrame({
              id: req.id,
              ok: true,
              result: await readTaskLog(taskLogDeps, req.params.sessionId, req.params.taskId, req.params.from, req.params.first ? 'first' : req.params.source)
            })
            break
          case 'queue.list':
            sendFrame({ id: req.id, ok: true, result: registry.queueList(req.params.sessionId) })
            break
          case 'queue.add':
            // A sister takes no order (docs/agents/sister.md).
            if (req.params.order && registry.sisterOf(req.params.sessionId)) throw new Error(SISTER_REFUSED)
            registry.setQuietAway(req.params.sessionId, req.params.quietAway)
            sendFrame({
              id: req.id,
              ok: true,
              result: registry.queueAdd(req.params.sessionId, req.params.text, {
                provider: req.params.provider,
                model: req.params.model,
                reasoning: req.params.reasoning,
                attachments: req.params.attachments,
                steer: req.params.steer,
                ask: req.params.ask,
                order: req.params.order,
                ...(req.params.order && req.params.orderId ? { orderId: req.params.orderId } : {}),
                by: userTextByOf(acting())
              })
            })
            break
          case 'queue.compactNext':
            sendFrame({ id: req.id, ok: true, result: registry.queueCompactNext(req.params.sessionId, { by: userTextByOf(acting()) }) })
            break
          case 'queue.remove':
            registry.queueRemove(req.params.sessionId, req.params.messageId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'queue.update':
            registry.queueUpdate(
              req.params.sessionId,
              req.params.messageId,
              {
                text: req.params.text,
                provider: req.params.provider,
                model: req.params.model,
                reasoning: req.params.reasoning
              },
              userTextByOf(acting())
            )
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'queue.reorder':
            registry.queueReorder(req.params.sessionId, req.params.order)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'queue.steer':
            await registry.queueSteer(req.params.sessionId, req.params.messageId)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.answer':
          {
            // His answer on its card is his word too, once the card took it (looks.ts heard); a card he dismissed, or
            // one that declined the answer, says nothing.
            const at = Date.now()
            const settled = await registry.answer(req.params.sessionId, req.params.requestId, req.params.answers)
            // A question no longer open (its turn ended, or it was answered meanwhile) took nothing: the card hears so.
            if (!settled) throw new Error('That question is closed: nothing was answered')
            if (req.params.answers?.some((answer) => answer.length)) threadLooks.heard(req.params.sessionId, userTextByOf(acting()), at)
            sendFrame({ id: req.id, ok: true, result: null })
          }
            break
          case 'session.tune':
            await registry.tune(req.params.sessionId, {
              fast: req.params.fast,
              ultrafast: req.params.ultrafast,
              context1m: req.params.context1m,
              model: req.params.model
            }, { his: isHisCall(principal, { desktop: hasDesktop(), peer: peerCalls.environmentOf(connection) !== null }) })
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.retype':
            await registry.retype(req.params.sessionId, req.params.threadType)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'session.context':
            sendFrame({
              id: req.id,
              ok: true,
              result: await registry.contextUsage(req.params.sessionId)
            })
            break
          case 'session.permission':
            await registry.setPermission(req.params.sessionId, req.params.permission)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          // App tools over WS (M10): the codex bridge's path to the same
          // registry operations the in-process claude toolset uses.
          case 'app.listThreads': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({
              id: req.id,
              ok: true,
              result: req.params.query?.trim()
                ? await appSearchThreads(registry, caller, req.params.query)
                : req.params.hosts === 'all'
                  ? await appListFleetThreads(registry, caller, req.params.allProjects)
                  : await appListThreads(registry, caller, req.params.allProjects)
            })
            break
          }
          case 'app.linksPropose': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: await appLinksPropose(sessionId, args) })
            break
          }
          case 'app.linkedWorkspaces': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            const result = await linkedWorkspacesNow(registry, caller)
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          case 'app.readThread': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            sendFrame({
              id: req.id,
              ok: true,
              result: await appReadThread(registry, req.params.threadId, caller)
            })
            break
          }
          case 'app.planComplete': {
            const caller = callerOf(registry, req.params.sessionId)
            // A project plan completes into its file; an ordinary plan into the plan flow.
            sendFrame({
              id: req.id,
              ok: true,
              result:
                caller.threadType === 'project-plan'
                  ? projectPlans.complete(caller.id)
                  : await registry.completePlan(caller.id, req.params)
            })
            break
          }
          case 'app.startThread': {
            const caller = registry.get(req.params.sessionId)
            if (!caller) throw new Error(`unknown session: ${req.params.sessionId}`)
            const result = await appStartThread(registry, caller, req.params)
            sendFrame({ id: req.id, ok: true, result })
            break
          }
          // Agent HTML pages: errors go back as the frame's error string,
          // which the bridge hands the model as an isError tool result.
          case 'app.htmlPreview': {
            const caller = callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: await appHtmlPreview(req.params, caller.id) })
            break
          }
          case 'app.browserTools': {
            const caller = callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: appBrowserTools(caller, (id) => registry.get(id)) })
            break
          }
          case 'app.browser': {
            const caller = callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: await appBrowserCall(caller, (id) => registry.get(id), req.params) })
            break
          }
          case 'app.serverTools': {
            sendFrame({ id: req.id, ok: true, result: await bridgeServerTools(callerOf(registry, req.params.sessionId)) })
            break
          }
          case 'peer.servers': {
            // Only from a socket registered as a computer: its threads and its service are that computer's, never a named one's.
            const from = peerCalls.environmentOf(connection)
            if (!from) throw new Error("forbidden: peer.servers is for a computer's registered link")
            sendFrame({ id: req.id, ok: true, result: await serversHost.peer(from, req.params) })
            break
          }
          case 'app.server': {
            sendFrame({ id: req.id, ok: true, result: await callServerTool(callerOf(registry, req.params.sessionId), req.params.tool, req.params.args) })
            break
          }
          case 'app.htmlRender': {
            const caller = callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: await appHtmlRender(caller.id, req.params) })
            break
          }
          case 'app.pageGuide': {
            callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: pageGuide(req.params) })
            break
          }
          // Citations: the registry refuses outside a research tree (the
          // bridge's tool table is static, so codex chats reach this too).
          case 'app.citeSource': {
            const caller = callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: registry.citeSource(caller.id, req.params) })
            break
          }
          // Orchestration over WS (the codex bridge's spawn path) — every
          // op takes the caller session and guards agentIds to its children.
          case 'app.spawnAgent':
            sendFrame({
              id: req.id,
              ok: true,
              result: await orchSpawnAgent(callerOf(registry, req.params.sessionId), req.params)
            })
            break
          case 'app.sendToAgent':
            sendFrame({
              id: req.id,
              ok: true,
              result: await orchSendToAgent(
                callerOf(registry, req.params.sessionId),
                req.params.agentId,
                req.params.message
              )
            })
            break
          case 'app.checkAgent':
            sendFrame({
              id: req.id,
              ok: true,
              result: await orchCheckAgent(callerOf(registry, req.params.sessionId), req.params.agentId)
            })
            break
          case 'app.waitForAgent':
            sendFrame({
              id: req.id,
              ok: true,
              result: await orchWaitForAgent(callerOf(registry, req.params.sessionId), req.params)
            })
            break
          case 'app.answerAgent':
            sendFrame({
              id: req.id,
              ok: true,
              result: await orchAnswerAgent(callerOf(registry, req.params.sessionId), req.params)
            })
            break
          case 'app.interruptAgent':
            sendFrame({
              id: req.id,
              ok: true,
              result: await orchInterruptAgent(
                callerOf(registry, req.params.sessionId),
                req.params.agentId
              )
            })
            break
          case 'app.listAgents':
            sendFrame({
              id: req.id,
              ok: true,
              result: await orchListAgents(callerOf(registry, req.params.sessionId))
            })
            break
          case 'app.listHosts':
            callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: orchListHosts() })
            break
          case 'app.listLimits':
            callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: orchListLimits() })
            break
          case 'app.mergeBranch': {
            const reviews = mergeReviews()
            const { sessionId, ...args } = req.params
            sendFrame({
              id: req.id,
              ok: true,
              result: reviews ? await reviews.mergeBranch(callerOf(registry, sessionId), args) : 'refused: merge reviews are not available here'
            })
            break
          }
          case 'app.reviewRequest': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: await reviewsEngine.request(callerOf(registry, sessionId), args) })
            break
          }
          case 'app.reportReview': {
            const { sessionId, ...report } = req.params
            sendFrame({ id: req.id, ok: true, result: reviewsEngine.report(callerOf(registry, sessionId), report) })
            break
          }
          case 'app.reviewRead': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: reviewsEngine.read(callerOf(registry, sessionId), args) })
            break
          }
          case 'app.reportFindings': {
            const reviews = mergeReviews()
            const { sessionId, ...report } = req.params
            sendFrame({
              id: req.id,
              ok: true,
              result: reviews ? reviews.reportFindings(callerOf(registry, sessionId), report) : 'refused: merge reviews are not available here'
            })
            break
          }
          case 'app.batchGate': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: await batchRuns.gate(callerOf(registry, sessionId), args) })
            break
          }
          case 'app.deployWatch': {
            sendFrame({ id: req.id, ok: true, result: await batchRuns.deployWatchTool(callerOf(registry, req.params.sessionId)) })
            break
          }
          case 'app.batchRules': {
            sendFrame({ id: req.id, ok: true, result: batchRuns.rulesTool(callerOf(registry, req.params.sessionId), req.params.rules ?? {}) })
            break
          }
          case 'app.adoptThread': {
            sendFrame({ id: req.id, ok: true, result: await batchRuns.adoptTool(callerOf(registry, req.params.sessionId), { threadId: req.params.threadId }) })
            break
          }
          case 'app.moveThread': {
            const master = callerOf(registry, req.params.sessionId)
            sendFrame({ id: req.id, ok: true, result: await batchRuns.moveTool(master, { threadId: req.params.threadId, to: req.params.to, endJobs: req.params.endJobs }) })
            break
          }
          case 'app.archiveThreads': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: await batchRuns.archiveTool(callerOf(registry, sessionId), args) })
            break
          }
          case 'app.restartElsewhere': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: await batchRuns.restartElsewhereTool(callerOf(registry, sessionId), args) })
            break
          }
          case 'app.playbook':
            sendFrame({ id: req.id, ok: true, result: playbookFor(callerOf(registry, req.params.sessionId), req.params.chapter) })
            break
          case 'app.needsYou': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: batchRuns.needsYouTool(callerOf(registry, sessionId), args) })
            break
          }
          // The bridge's pin_look and build_look (looks.ts), for Codex and Muse prototype threads.
          case 'app.pinLook': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: await threadLooks.pin(callerOf(registry, sessionId), args) })
            break
          }
          case 'app.buildLook': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: buildAnswer(await threadLooks.build(callerOf(registry, sessionId), args, { kind: 'thread', sessionId })) })
            break
          }
          case 'looks.get':
            sendFrame({ id: req.id, ok: true, result: threadLooks.get(req.params.sessionId) })
            break
          // The Prototypes place: a project's prototypes on this host that have pinned looks.
          case 'looks.list':
            sendFrame({ id: req.id, ok: true, result: threadLooks.list(req.params.projectId) })
            break
          // His notes on a look: kept at once, sent as one message of his. The press is his (looks.ts noteRefusal).
          case 'looks.note': {
            const { sessionId, ...args } = req.params
            const doc = threadLooks.note(sessionId, args, userTextByOf(acting()))
            if (typeof doc === 'string') throw new Error(doc.replace(/^refused: /, ''))
            sendFrame({ id: req.id, ok: true, result: doc })
            break
          }
          case 'looks.note.remove': {
            const doc = threadLooks.removeNote(req.params.sessionId, req.params.noteId, userTextByOf(acting()))
            if (typeof doc === 'string') throw new Error(doc.replace(/^refused: /, ''))
            sendFrame({ id: req.id, ok: true, result: doc })
            break
          }
          case 'looks.notes.send': {
            const doc = await threadLooks.sendNotes(req.params.sessionId, userTextByOf(acting()))
            if (typeof doc === 'string') throw new Error(doc.replace(/^refused: /, ''))
            sendFrame({ id: req.id, ok: true, result: doc })
            break
          }
          // His pick ("Build this"): a new thread of his, at his New threads access; a key without approve is held to edits.
          case 'looks.build': {
            const proto = registry.get(req.params.sessionId)
            if (!proto) throw new Error(`unknown session: ${req.params.sessionId}`)
            // The press is his: a thread on the local socket picks through its own build_look (looks.ts pressRefusal).
            const notHis = pressRefusal(userTextByOf(acting()))
            if (notHis) throw new Error(notHis)
            const built = await threadLooks.build(proto, { look: req.params.lookId, rev: req.params.rev, notes: req.params.notes }, userTextByOf(acting()), principal.kind === 'remote' ? accessCeiling(principal.caps) : undefined)
            if (typeof built === 'string') throw new Error(built.replace(/^refused: /, ''))
            sendFrame({ id: req.id, ok: true, result: built })
            break
          }
          // The bridge's add-on tools (addons/tools.ts), for codex and Muse threads.
          case 'app.addonList':
            sendFrame({ id: req.id, ok: true, result: appAddonList(addonToolDeps, callerOf(registry, req.params.sessionId), 'bridge') })
            break
          // A Work thread's add and remove are held to its own workspace, as Claude's tools hold them (apptools.ts workAddonArgs).
          case 'app.addonAdd': {
            const { sessionId, ...args } = req.params
            const caller = callerOf(registry, sessionId)
            const held = workAddonArgs(caller, args)
            sendFrame({ id: req.id, ok: true, result: typeof held === 'string' ? held : await appAddonAdd(addonToolDeps, caller, held, 'bridge') })
            break
          }
          case 'app.addonRemove': {
            const { sessionId, ...args } = req.params
            const caller = callerOf(registry, sessionId)
            const held = workAddonArgs(caller, args)
            sendFrame({ id: req.id, ok: true, result: typeof held === 'string' ? held : await appAddonRemove(addonToolDeps, caller, held) })
            break
          }
          case 'app.addonSignIn': {
            const { sessionId, ...args } = req.params
            const caller = callerOf(registry, sessionId)
            const held = workAddonArgs(caller, args)
            sendFrame({ id: req.id, ok: true, result: typeof held === 'string' ? held : await appAddonSignIn(addonToolDeps, caller, held, 'bridge') })
            break
          }
          case 'app.addonKey': {
            const { sessionId, ...args } = req.params
            const caller = callerOf(registry, sessionId)
            const held = workAddonArgs(caller, args)
            sendFrame({ id: req.id, ok: true, result: typeof held === 'string' ? held : await appAddonKey(addonToolDeps, caller, held, 'bridge') })
            break
          }
          case 'app.addonEdit': {
            const { sessionId, ...args } = req.params
            const caller = callerOf(registry, sessionId)
            const held = workAddonArgs(caller, args)
            sendFrame({ id: req.id, ok: true, result: typeof held === 'string' ? held : await appAddonEdit(addonToolDeps, caller, held) })
            break
          }
          case 'app.addonRecipe':
            sendFrame({ id: req.id, ok: true, result: appAddonRecipe(req.params) })
            break
          case 'app.addonFind': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: appAddonFind(addonToolDeps, callerOf(registry, sessionId), args) })
            break
          }
          case 'app.addonCall': {
            const { sessionId, ...args } = req.params
            sendFrame({ id: req.id, ok: true, result: await appAddonCall(addonToolDeps, callerOf(registry, sessionId), args) })
            break
          }
          // Computer use (computer/rpc.ts): the live sessions and Stop, then the bridge's tools.
          case 'computer.sessions':
            sendFrame({ id: req.id, ok: true, result: computerRpc.sessions() })
            break
          case 'computer.stop':
            sendFrame({ id: req.id, ok: true, result: await computerRpc.stop(req.params.sessionId) })
            break
          case 'computer.code':
            // his one-time code goes to the card's waiter alone: never a row, a log line or a thread (computer/codeCard.ts)
            sendFrame({ id: req.id, ok: true, result: { taken: registry.giveCode(req.params.sessionId, req.params.requestId, req.params.code) } })
            break
          case 'computer.drive': {
            const { computer, driver } = req.params
            // Take over goes by the watch rule (shared/video/watchRule.ts): a managed computer's window never drives a tile
            const refused = driveRefusal(principal.kind === 'remote' ? principal.keyId : null)
            if (refused) throw new Error(refused)
            await driveComputer(computer, driver)
            // Push updated driver rows immediately instead of waiting up to 250 ms for the coalescer,
            // so Take over / Hand back never flashes back while the client awaits confirmation.
            computerRpc.flush()
            sendFrame({ id: req.id, ok: true, result: { driver } })
            break
          }
          case 'power.status':
            sendFrame({ id: req.id, ok: true, result: keepAwake.status() })
            break
          // Code-only updates (contract-code.ts): the pack script's word, a Mac's asks, This Mac's switch.
          case 'code.announce':
            sendFrame({ id: req.id, ok: true, result: codeOffers.announce(req.params.dir) })
            break
          // A computer linked here published a release: every host registered here hears it (releaseAnnounce.ts).
          case 'release.announce':
            releaseAnnouncer.told(peerCalls.environmentOf(connection) ?? 'a computer', req.params.version)
            sendFrame({ id: req.id, ok: true, result: null })
            break
          case 'code.latest':
            sendFrame({ id: req.id, ok: true, result: codeOffers.latest() })
            break
          case 'code.chunk':
            sendFrame({ id: req.id, ok: true, result: codeOffers.chunk(req.params.commit, req.params.offset, req.params.length, req.params.packSha256) })
            break
          case 'code.settings.get':
            sendFrame({ id: req.id, ok: true, result: codeUpdates.settings() })
            break
          case 'code.settings.set':
            sendFrame({ id: req.id, ok: true, result: codeUpdates.setHost(req.params.host) })
            break
          case 'power.settings.set':
            sendFrame({ id: req.id, ok: true, result: keepAwake.setMode(req.params.keepAwake) })
            break
          case 'limits.settings':
            sendFrame({ id: req.id, ok: true, result: registry.limitSettings() })
            break
          case 'limits.settings.set':
            sendFrame({ id: req.id, ok: true, result: registry.setLimitSettings(req.params) })
            break
          case 'load.get':
            sendFrame({ id: req.id, ok: true, result: await hostLoad.read() })
            break
          case 'running.get':
            sendFrame({ id: req.id, ok: true, result: await runningRef.current!.read(req.params?.scope) })
            break
          case 'running.stop':
            sendFrame({ id: req.id, ok: true, result: await stopRunning(req.params) })
            break
          case 'hosts.facts':
            hostsSinks.add(hostsSink)
            sendFrame({ id: req.id, ok: true, result: hostsTable.answer() })
            break
          case 'hosts.unwatch':
            hostsSinks.delete(hostsSink)
            sendFrame({ id: req.id, ok: true, result: { ok: true } })
            break
          case 'sync.status':
            sendFrame({ id: req.id, ok: true, result: await syncBook.status() })
            break
          case 'checkouts.list': {
            const box = syncPolicyBook ? null : policyHome()
            sendFrame({ id: req.id, ok: true, result: box ? await box.request<CheckoutsList>('checkouts.list', {}) : await checkoutsAnswer() })
            break
          }
          case 'checkouts.pick.set': {
            // The pick lives in the computer's sync options on the box (remote/syncPolicy.ts); this is its older door.
            if (!syncPolicyBook) {
              const refused = forwardRefusal(req.method, mine())
              if (refused) throw new Error(refused)
              const home = policyHome()
              if (!home) throw new Error('checkouts.pick.set: the box is out of reach')
              sendFrame({ id: req.id, ok: true, result: await home.request<CheckoutsList>('checkouts.pick.set', req.params) })
              break
            }
            // Through the same caller rule as sync.policy.set (policyCallerRef).
            syncPolicyBook.setPick(policyCallerRef!(principal, connection), req.params.host, req.params.projects)
            sendFrame({ id: req.id, ok: true, result: await checkoutsAnswer() })
            break
          }
          case 'checkouts.pull':
            sendFrame({ id: req.id, ok: true, result: await checkouts.pull(req.params.project, principal.kind !== 'local') })
            break
          case 'macBridge.asks.report': {
            // Only from a socket registered as a computer: the asks are that computer's, never a named one's.
            const from = peerCalls.environmentOf(connection)
            if (!from || !farAsksRef) throw new Error('forbidden: macBridge.asks.report is for a computer\'s registered link')
            sendFrame({ id: req.id, ok: true, result: farAsksRef.report(from, connection, req.params.asks as unknown as FarAskReport[]) })
            break
          }
          case 'macBridge.far.list':
            sendFrame({ id: req.id, ok: true, result: farAsksRef && farWhoRef ? farAsksRef.list(connection, () => farWhoRef!(principal), (push) => sendFrame(push)) : [] })
            break
          case 'macBridge.far.decide':
            if (!farAsksRef || !farWhoRef) throw new Error('that ask is no longer waiting')
            sendFrame({ id: req.id, ok: true, result: await farAsksRef.decide(farWhoRef(principal), req.params) })
            break
          case 'sync.now': {
            const from = principal.kind === 'remote' ? (peerCalls.environmentOf(connection) ?? null) : null
            sendFrame({ id: req.id, ok: true, result: await syncBook.now(req.params ?? {}, from, syncMay(syncCaller(principal, connection))) })
            break
          }
          case 'sync.policy.get':
          case 'sync.policy.set': {
            // Kept on the box; another computer asks its box with its own key, and reads its own row again after a set.
            if (!syncPolicyBook) {
              // A read goes for anyone here; a set only for his own window, never a thread.
              const refused = req.method === 'sync.policy.set' ? forwardRefusal(req.method, mine()) : null
              if (refused) throw new Error(refused)
              const home = policyHome()
              if (!home) throw new Error(`${req.method}: the box is out of reach`)
              const result = await home.request(req.method, req.params ?? {})
              if (req.method === 'sync.policy.set') void syncPolicyHere.refresh(home.id)
              sendFrame({ id: req.id, ok: true, result })
              break
            }
            const caller = policyCallerRef!(principal, connection)
            const env = callerEnvOf(principal, connection)
            if (req.method === 'sync.policy.set') {
              const p = req.params
              if (p.checkouts !== undefined) syncPolicyBook.setPick(caller, p.environmentId, p.checkouts)
              else if (p.kind && p.value) syncPolicyBook.set(caller, env, p.environmentId, p.kind, p.value)
              else throw new Error('sync.policy.set: name a kind and a value, or checkouts')
            }
            const computers = syncPolicyBook.list(caller, env)
            sendFrame({ id: req.id, ok: true, result: { computers } })
            break
          }
          case 'fleet.wants':
          case 'fleet.update.run':
          case 'fleet.update.cancel': {
            // Kept on the box; another computer asks its box with its own key, a press only for its own window.
            if (!fleetWants) {
              const refused = req.method === 'fleet.wants' ? null : forwardRefusal(req.method, mine())
              if (refused) throw new Error(refused)
              const home = policyHome()
              if (!home) throw new Error(`${req.method}: the box is out of reach`)
              sendFrame({ id: req.id, ok: true, result: await home.request(req.method, req.params ?? {}) })
              break
            }
            // The same caller rule as a sync option's set: a key paired as his phone is the phone, any other unplaced
            // key an old full key, refused; this host's own socket is the box, which never presses.
            const caller = policyCallerRef!(principal, connection)
            const asker = { caller, env: callerEnvOf(principal, connection) }
            if (req.method === 'fleet.update.run') sendFrame({ id: req.id, ok: true, result: fleetWants.run(asker, req.params.targets) })
            else if (req.method === 'fleet.update.cancel') sendFrame({ id: req.id, ok: true, result: fleetWants.cancel(asker, req.params.environmentId, req.params.item) })
            else sendFrame({ id: req.id, ok: true, result: fleetWants.list(principal.kind === 'local' ? null : caller, asker.env) })
            break
          }
          case 'fleet.report': {
            // A computer's word on its own want, over its own registered link alone.
            const from = peerCalls.environmentOf(connection)
            if (!fleetWants || !from) throw new Error("forbidden: fleet.report is a computer's word to its box")
            fleetWants.report(from, req.params)
            sendFrame({ id: req.id, ok: true, result: { ok: true } })
            break
          }
          case 'userServers.get':
            sendFrame({ id: req.id, ok: true, result: userServers.list() })
            break
          case 'userServers.set':
            sendFrame({ id: req.id, ok: true, result: userServers.set(req.params.name, req.params.rule) })
            break
          case 'computer.settings.get':
            sendFrame({ id: req.id, ok: true, result: computerSettings.get() })
            break
          case 'computer.settings.set':
            sendFrame({ id: req.id, ok: true, result: computerSettings.set(req.params) })
            break
          case 'computer.verdicts.forget':
            sendFrame({ id: req.id, ok: true, result: computerSettings.forget(req.params.bundleId) })
            break
          case 'computer.permissions':
            sendFrame({ id: req.id, ok: true, result: await computerSettings.permissions() })
            break
          case 'computer.service.retry':
            sendFrame({ id: req.id, ok: true, result: await computerSettings.retry() })
            break
          case 'app.computer':
            sendFrame({ id: req.id, ok: true, result: await computerSocket.call(req.params) })
            break
          case 'app.computerCancel':
            sendFrame({ id: req.id, ok: true, result: computerSocket.cancel(req.params) })
            break
          case 'app.computerTools':
            sendFrame({ id: req.id, ok: true, result: computerSocket.tools(req.params) })
            break
          case 'review.override': {
            const reviews = mergeReviews()
            if (!reviews) throw new Error('merge reviews are not available here')
            sendFrame({ id: req.id, ok: true, result: await reviews.override(req.params.sessionId, req.params.runId) })
            break
          }
        }
      } catch (err) {
        refuse(req, sendFrame, err)
      }
    }

    /** A bulk request's answer frame, kept for every request that joined it
     *  (lane.ts); null when the handler finished without one, so the slot
     *  frees. An answer later than that still reaches this socket. */
    const captureAnswer = (req: ClientRequest): Promise<ServerResponse | null> =>
      new Promise((resolve) => {
        let settled = false
        const capture = (frame: ServerFrame): void => {
          if ('push' in frame || frame.id !== req.id) return sendFrame(frame)
          if (settled) return sendFrame(frame)
          settled = true
          resolve(frame)
        }
        void serve(req, capture).finally(() => {
          if (settled) return
          settled = true
          resolve(null)
        })
      })

    ws.on('close', () => {
      browserPeerConnections.delete(connection)
      socketClosed = true
      coalescer.dispose()
      focus.drop(connection)
      deskFocus.delete(connection)
      offBootResume()
      offAway()
      offAppearance()
      offLayout()
      offLayoutReset()
      offHostName()
      computersListeners.delete(onComputers)
      setupListeners.delete(onSetup)
      offStores()
      offTests()
      offComputer()
      offComputerSettings()
      computerSocket.close()
      offGrants()
      offWork()
      workSocket.abort()
      offMeta()
      offNotes()
      offCopies()
      offLooks()
      offBatch()
      offBoard()
      offBoardStatus()
      offBoardEta()
      offMasterEta()
      offRunPlan()
      offMasterLine()
      offBoardSeen()
      boardWatch.drop(connection)
      offSister()
      offSisterDelta()
      offSisterRuns()
      offSisterMeter()
      for (const watch of sisterWatch.get(connection)?.values() ?? []) {
        if (watch.legacyTimer) clearTimeout(watch.legacyTimer)
      }
      sisterWatch.delete(connection)
      offCatalog()
      offQueue()
      offLive()
      checkpointSinks.delete(onCheckpoint)
      offBuild()
      offDevRuns()
      offAccounts()
      offRemoved()
      offMoved()
      offReviewPins?.()
      if (reviewsWatcher) reviewsLists.unwatch(reviewsWatcher)
      offAsks?.()
      offBoards?.()
      offPictures?.()
      unsubscribeAccounts?.()
      offMacBridge?.()
      if (localSink) localSinks.delete(localSink)
      if (remoteSink) remoteSinks.delete(remoteSink)
      hostsSinks.delete(hostsSink)
      for (const off of offHostLogs) off()
      offResources()
      heldListeners.delete(onHeld)
      peerCalls.drop(connection)
      linkRefusals.clear(connection)
      farAsksRef?.closed(connection)
      deviceBindings.dropConnection(connection)
      deviceSockets.delete(connection)
      hostDevices.dropConnection(connection)
      previews?.dropConnection(previewConnection)
      vmPreviews?.dropConnection(previewConnection)
      videoRelay.dropConnection(previewConnection)
      serversHost.dropConnection(previewConnection)
      computerHistoryRpc?.dropConnection(previewConnection)
      videoWatchers.dropConnection(previewConnection)
      for (const off of unsubs.values()) off()
      unsubs.clear()
      for (const off of fsWatches.values()) off()
      fsWatches.clear()
    })
    // The thread the window's dial named, read now as its `session.events` would be (wire.ts serveResume).
    if (resume && profile === 'remote') {
      void serveResume(resume, {
        host: registry,
        refusal: async (req) => {
          const refused = callerRefusal(req) ?? workBridgeRefusal(req.method, (req as { params?: unknown }).params, (id) => registry.get(id))
          if (refused) return refused
          await fenceCallerRequest(req)
          return null
        },
        hold: (sessionId) => {
          const held: EventRow[] = []
          const off = registry.subscribe(sessionId, (row) => held.push(row))
          return () => {
            off()
            return held
          }
        },
        open: () => ws.readyState === ws.OPEN,
        send: sendFrame,
        emit: (row) => {
          countPush('event')
          emitPush({ push: 'event', row })
        },
        subscribe: () => subscribeSocket(resume.sessionId)
      }).catch((err) => console.warn(`[remote] resume of ${resume.sessionId} failed: ${err}`))
    }
  }

  httpServer.on('upgrade', (req, socket, head) => {
    // A browser page that is not the app's own (a site, a live Office guest) never reaches the local trust.
    if (!originAllowed(req.headers.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    // LSP tunnel (docs/PLAN-3.md M13): raw JSON-RPC, no contract schema in
    // the hot path. Same localhost-only single-user trust as everything
    // else; the serverId is validated against the pool.
    const url = req.url ?? ''
    // A live video stream's own socket (video/sockets.ts): a ticket this desktop's own socket asked for.
    if (url.startsWith(VIDEO_PATH)) {
      const refused = videoSockets.upgrade(req, socket, head, 'local')
      if (refused !== null) refuseVideoUpgrade(socket, refused)
      return
    }
    // A server terminal's or file's own socket (servers/streams.ts), by the same kind of ticket.
    if (url.startsWith(SERVER_STREAM_PATH)) {
      const refused = serverStreams.upgrade(req, socket, head, 'local')
      if (refused !== null) refuseVideoUpgrade(socket, refused)
      return
    }
    // A machine of his publishing to this host over loopback (the two-instance proof; a real one dials the listener).
    if (url.startsWith(VIDEO_PUBLISH_PATH)) {
      const refused = videoPublishing.upgrade(req, socket, head)
      if (refused !== null) refuseVideoUpgrade(socket, refused)
      return
    }
    if (url.startsWith('/lsp/') || url.startsWith('/dap/')) {
      wssLocal.handleUpgrade(req, socket, head, (ws) => {
        if (url.startsWith('/lsp/')) attachLspSocket(url.slice('/lsp/'.length), ws)
        else attachDapSocket(url.slice('/dap/'.length), ws)
      })
      return
    }
    const profile = profileFor({ principal: LOCAL_PRINCIPAL, url })
    const wss = profile === 'remote' ? wssRemote : wssLocal
    // A thread's shell names itself (tc-local's ?thread=): what it writes is the thread's (userTextBy.ts).
    const thread = localThreadOf(url, (id) => !!registry.get(id))
    // Each socket gets a principal of its own, so the window's mark (needClear.ts `markOwnWindow`) sits on one socket alone.
    // And each is born bare (`socket`): the port proves nothing of who opened it (localCaller.ts).
    const principal: Principal = thread ? { kind: 'local', socket: true, thread } : { kind: 'local', socket: true }
    wss.handleUpgrade(req, socket, head, (ws) => attach(ws, principal, profile))
  })

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(0, '127.0.0.1', () => {
      stampBoot('listening')
      resolve()
    })
  })
  const address = httpServer.address()
  const port = typeof address === 'object' && address ? address.port : 0
  ownPort = port
  // Old mirrors of threads inside the Work fence leave the code checkouts before any thread is resumed or started (A R9-S1).
  // Bounded: a stalled mount never holds his start; past 3 s the pass finishes in the background (A R12-O6), and a code
  // harness in a checkout not yet cleared waits for that checkout alone (mirror.ts fencedClearOf, R1-S1).
  const fencedCleared = clearFencedMirrors(registry).then((n) => n && bootMark('fenced-mirrors cleared', `${n} files`)).catch((err) => console.error('[mirror] fenced cleanup failed', err))
  await Promise.race([fencedCleared, new Promise((resolve) => setTimeout(resolve, 3_000).unref())])
  stampBoot('hello-ready')
  bootMark('listening')
  if (options.workAfter)
    void mountWork().catch((err: unknown) => {
      workFailed(err)
      if (!closing) console.error('[work] Work did not mount:', err)
    })
  startProbes()
  // The boot waits for the fixed port's listener, not for the endpoints' publish behind it: that waits for linked
  // hosts to take them (ownerBrowserEndpoints.ts) and until it lands the endpoints read undefined, as in any restart.
  const bootRemote = restartRemoteSteps()
  const remotePublished = bootRemote.published.catch((err: unknown) => console.error('[remote] browser endpoints not published:', err))
  await bootRemote.listening
  bootMark('remote-ready')
  // Servers and gateway up: the threads cut by the last shutdown resume now.
  // Queued threads (scheduler.ts) start only once that resume is done, so a
  // restart never starts a queued batch on top of the resumed turns.
  try {
    const revived = registry.reviveBootFailures()
    if (revived.length) console.log(`[resume] ${revived.length} thread(s) an earlier boot failed before LifeOS was up go on: ${revived.join(', ')}`)
  } catch (error) {
    console.error('[resume] looking for threads an earlier boot failed:', error)
  }
  // On a computer that runs on given accounts nothing is signed in but those rows, and a thread is given one from the
  // first read of the vault: resumed before it, its turn went out with no account and failed (a worker's restart,
  // scripts/e2e-workers.ts). The read asks no provider; a vault that does not answer holds the resume 10 s at most.
  if (givenHost.current())
    await Promise.race([accounts.routeNow(), new Promise<void>((resolve) => setTimeout(resolve, 10_000).unref())]).catch((error) => console.error('[resume] the accounts were not read first:', error))
  const bootResume = bootResumer.run().catch((error) => console.error('[resume] boot resume failed:', error)).finally(bootResumed)
  // The limit resumer starts once the boot resumer has claimed its threads (`run` fills `resumePending` before its
  // first wait), so a thread both could bring back has one owner. Proof seams (scripts/e2e-limit-resume.ts): how
  // often it looks, and its waits between resumes.
  const limitWaits = (process.env.TEMP_CODE_LIMIT_WAITS_MS ?? '').split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0)
  if (limitWaits.length) registry.limitWaits = limitWaits
  registry.startLimitResumer(Number(process.env.TEMP_CODE_LIMIT_TICK_MS) || undefined)
  // A run plan starts nothing before the boot resume either; then it settles the starts a restart cut (runner.ts).
  runPlans.runner.holdUntil(bootResume)
  // The boot's hold on every start ends with it: the forecasts that had no start to count on look again.
  void bootResume.finally(() => etasNow()?.waitsChanged()).catch(() => undefined)
  // A batch's deploy that restarted this process: closed from the trigger's files, then `then` (batch.ts).
  void bootResume.then(() => batchRuns.resumeAfterBoot()).catch((err) => console.log(`[batch] resume: ${err instanceof Error ? err.message : String(err)}`))
  // The landings that waited in a merge line, or ran their gate, when the host stopped: run again in their places.
  void bootResume
    .then(() => {
      const rearmed = mergeReviews()?.rearm() ?? 0
      if (rearmed) console.log(`[landing] ${rearmed} landing${rearmed === 1 ? '' : 's'} that waited when the host stopped run again`)
      // What comes back has come back: a minute more for it to reach its line, then the places left are forgotten.
      gateQueue().settle()
    })
    .catch((err) => console.log(`[landing] rearm: ${err instanceof Error ? err.message : String(err)}`))
  // The words that waited on a thread whose turn was over when the host stopped.
  void bootResume.then(() => registry.sendKeptQueues()).catch((err) => console.log(`[queue] kept words: ${err instanceof Error ? err.message : String(err)}`))
  // A question kept open across the restart, on a thread already away: answered now, as the flip would have.
  void bootResume.then(() => registry.answerAwayWaiting()).catch((err) => console.log(`[away] waiting questions: ${err instanceof Error ? err.message : String(err)}`))
  // Empty placeholder threads an older New thread… made at the click are archived once, on a quiet loop.
  void bootResume
    .then(() => yieldUntilIdle())
    .then(() => registry.archiveEmptyThreads())
    .catch((err) => console.log(`[sessions] empty-thread sweep: ${err instanceof Error ? err.message : String(err)}`))

  // Codex reaches the app tools through the stdio bridge (M10). The app's
  // own location covers dev (repo root) and packaged
  // (Contents/Resources/app); the cwd fallback is for the standalone
  // scripts/e2e-*.ts runs, which have no app path to pass in.
  const bridgeScript = resolve(options.appPath ?? process.cwd(), 'scripts', 'app-mcp-bridge.mjs')
  if (existsSync(bridgeScript)) {
    const launch = await resolveAppBridgeLaunch()
    setAppBridge({ port, scriptPath: bridgeScript, command: launch.command, env: launch.env, tokens: MacThreadTokens.fromEnv(process.env, 'app-bridge', 'TEMP_CODE_APP_TOKEN_SEED') })
    if (launch.note) console.error(`[app-bridge] ${launch.note}`)
  } else {
    console.error(
      `[app-bridge] app-mcp-bridge.mjs not found at ${bridgeScript} — app tools are off for Codex, Muse and Antigravity threads`
    )
    setAppBridge(null, bridgeScript)
  }

  // The hub names this host by its environment id: what a phone's saved host is keyed by (thread L6).
  const hub = hubFromEnv({ environmentId, name: hostLabel(), version: build.version })
  // Thread transitions → the hub, each key's own webhook, and in-process
  // listeners (remote/notifier.ts). The hub's host id names this host in
  // both payloads so a receiver sees one id whichever way a notice came.
  const notifier = new Notifier({
    registry,
    batchSpecs: (id) => batchRuns.noticeSpecs(id),
    stuckMinutes: () => readRemoteSettings(store).stuckMinutes,
    origin: () => pairingOrigin(readRemoteSettings(store), remote?.port ?? 0),
    // The notification's subtitle: the project's name, else the workspace's.
    place: (meta) =>
      (meta.projectId ? registry.getProject(meta.projectId)?.name : null) ??
      (meta.workspaceId ? registry.listWorkspaces().find((w) => w.id === meta.workspaceId)?.name : null) ??
      null,
    // The payload's tc.host: the phone adds it to the subtitle when several hosts are paired.
    hostName: () => hostLabel(),
    // A thread a window shows its person right now: the phone hears nothing of it (attention.ts, FocusSignal).
    onScreen: (id) => focus.isNamed(id),
    quietPost: (id) => statusSummaries.askedOnPhone(id),
    // A person is at a window of this machine's own app with a thread in front: a Work interrupt shows there. A phone
    // reading a thread, or a browser at /ui, is not that: neither shows the toast.
    present: () => hasDesktop() && deskFocus.size > 0,
    // A thread here in another host's batch is quiet as a batch thread is: its master, there, tells him.
    remoteBatch: (meta) => !!crossHostThreads.batchOwnerOf(meta)
  })
  workNotifier = notifier
  needsNotifier.current = notifier
  // The person-facing sinks (the hub, local APNs) skip an onScreen notice; webhooks, the relay (its carrier's webhooks) and the Live Activity take every one.
  if (hub) {
    notifier.onNotice(
      (n) =>
        n.onScreen ? undefined : void hub.notify({ event: n.event, threadId: n.threadId, title: n.title, subtitle: n.subtitle, body: n.body, url: n.url, ts: n.ts, seq: n.seq, kind: n.kind, requestId: n.requestId, choices: n.choices, hostName: n.hostName, held: n.held, need: n.need, serverAsk: n.serverAsk, work: n.work })
    )
  }
  // A host with the key posts every notice to its phones itself.
  if (apns)
    notifier.onNotice((n) =>
      n.onScreen ? undefined : pushRegistry.deliver({ event: n.event, threadId: n.threadId, seq: n.seq, title: n.title, subtitle: n.subtitle, body: n.body, kind: n.kind, requestId: n.requestId, choices: n.choices, hostName: n.hostName, held: n.held, need: n.need, serverAsk: n.serverAsk, work: n.work, ts: n.ts }).then(() => undefined)
    )
  // Threads with a Live Activity on a phone: every change of what the card
  // shows goes out as a liveactivity push (coalesced for the task line), and
  // a needs-you notice gives the waiting state its reason; a watching
  // master's card counts its batch's children and names the engine's step,
  // re-read whenever the batch moves; registrations the hub never took are
  // offered again.
  /** The masters whose stored status line is being read for their card. */
  const cardLineReads = new Set<string>()
  const activityFeed = new ActivityFeed({
    registry,
    push: pushRegistry,
    hub: () => hub,
    local: () => apns !== null,
    isMaster: (m) => m.isMaster === true,
    batch: (id) => {
      const kids = batchChildren(registry, id)
      if (!kids.length) return null
      const running = runningStep(batchRuns.get(id).steps)
      const status = boardDigests.statusNow(id)
      // Not read on this host yet (no board has asked): read its stored line, then the card says it.
      if (status === undefined && !cardLineReads.has(id)) {
        cardLineReads.add(id)
        void boardDigests.lineOf(id).then(() => activityFeed.poke(id), () => undefined).finally(() => cardLineReads.delete(id))
      }
      return { ...batchTally(kids, batchRuns.passFloor(id), (kid) => registry.hasCompletedTurn(kid)), step: masterCardLine(status?.line, running?.name) }
    }
  })
  activityFeed.start()
  batchRuns.onChange((state) => activityFeed.poke(state.masterId))
  // A master's status is its card's line: the card re-reads it at each status row of a thread with a card,
  // whether or not a board is open (a status push goes only to the sockets watching the master), a sub-master's
  // too. The board's own listener, attached before this one, has taken the row by now.
  registry.onEvent((row) => {
    if (row.event.type === 'status-update') activityFeed.poke(row.sessionId)
  })
  // The waiting kind gives no reason: the card would read "Needs you  Needs you".
  notifier.onNotice((n) => {
    if (isThreadNotice(n) && n.event === 'needs_you' && n.kind !== 'waiting') activityFeed.needsYou(n.threadId, n.body)
  })
  void pushRegistry.resync()
  notifier.onNotice((n) => {
    // A webhook is told of threads: a notice of Work's has none.
    if (!isThreadNotice(n)) return
    const targets = remoteAuth.webhookTargets(n.event)
    if (targets.length === 0) return
    return deliverWebhooks(targets, webhookPayload(n, process.env.TEMP_CODE_HUB_HOST_ID || environmentId)).then(() => undefined)
  })
  // A host with no delivery of its own sends its notices through the hosts it links to (remote/relayServe.ts).
  notifier.onNotice((n) => relayServer.onNotice(n))
  notifier.start()
  serversHost.start()

  bootMark('server-ready')
  return {
    port,
    uiOpen: { set: (opener) => void (uiOpener.current = opener) },
    codeWindowMounted: () => codeUpdates.windowMounted(),
    woke: () => void peers.wake().then((ends) => ends.length && recordPeerWake(peerWakeLine(ends))),
    environmentId,
    accountSync,
    projectLinker,
    launchMirror,
    relay: hostRelay,
    relayServer,
    presence,
    remotePage: async (host, sessionId, pageId) => {
      const { html } = await readFrom<{ html: string | null }>(host, 'page.read', { sessionId, pageId }, 30_000)
      return html
    },
    remoteMedia: (host, token, offset, length) => readFrom<MediaRange | null>(host, 'media.read', { token, offset, length }, 60_000),
    attach,
    isInteractive: (sessionId) => focus.isInteractive(sessionId),
    remoteAuth,
    video: { relay: videoRelay, rpc: videoRpc },
    computer: { rpc: computerRpc },
    get remote() {
      return remote
    },
    remotePublished,
    hub,
    servers: serversHost,
    notifier,
    registry,
    store,
    gateway,
    accounts: m3a.accounts,
    notes: m3a.notes,
    build,
    masterRelease,
    hostFacts,
    batches: batchRuns,
    masters: mastersWatch,
    watchers: videoPublisher,
    resources,
    hostDevices,
    projectPlans,
    macBridge,
    revealLocal: async (params) => {
      await (work ?? (await workUp)).handle({ id: 'handoff', method: 'work.reveal', params }, LOCAL_PRINCIPAL)
    },
    workSwitch: {
      enabled: () => {
        try {
          return work ? work.settings.enabled() : false
        } catch {
          return false
        }
      },
      onChange: (fn) => {
        try {
          if (work) return work.settings.onChange(() => fn())
          // Not mounted yet (Work off at boot): hear it from the mount on, and read the switch once then.
          let off: (() => void) | null = null
          let gone = false
          void workUp.then((mounted) => {
            if (gone) return
            off = mounted.settings.onChange(() => fn())
            fn()
          })
          return () => {
            gone = true
            off?.()
          }
        } catch {
          return () => {}
        }
      }
    },
    close: async () => {
      closing = true
      // First, and both before any wait: a landing stops before its next step and writes nothing once the registry
      // closes, and the batch's end, which lands its holds through those landings, closes with them (a landing
      // stopped here is no failed merge to it; its land step stays running for the next boot).
      // The places in line stay as they were written: the landings that leave it now come back to them.
      gateQueue().freeze()
      mergeReviews()?.dispose()
      batchRuns.dispose()
      await stopMirrors(registry)
      masterRelease.stop()
      keepAwake.stop()
      notifier.stop()
      activityFeed.stop()
      apns?.close()
      hub?.stop()
      offLearnedBrowserOrigin()
      offPublicBrowserOrigin()
      await remoteRestart
      await remote?.close()
      stopStallMonitor()
      stopLoopWatch()
      guard.stop()
      laneGate.dispose()
      clearTimeout(warmKickoff)
      clearInterval(warmTimer)
      builder.disposeAll()
      devRuns.disposeAll()
      await gateway.stop()
      addonGrantHook.current = null
      addonGrantsHook.current = null
      configureOwnSignIn(null)
      addonGrants.close()
      setAppAddons(null)
      setAppWork(null)
      registry.setToolNotice(null)
      registry.setFirstNotice(null)
      work?.close()
      stopScopeFlips()
      addonExposure.dispose()
      await addonHost.stop()
      execBroker.stop()
      clearInterval(syncTimer)
      clearInterval(staleStatusTimer)
      mastersWatch.stop()
      usageSamples.current = null
      usageAnswers.current = null
      accountSync.close()
      given?.close()
      givenComputerHooks.current = null
      harnessSync.close()
      hostJobs.deploy.dispose()
      hostJobs.publish.dispose()
      signingWatch.stop()
      drainDoor.dispose()
      updateDrain.dispose()
      nightProofs?.dispose()
      memorySync.close()
      projectLinker.close()
      projectSettings.close()
      rulesSync.close()
      storeSync.close()
      configureClaudeSkillRoots(null)
      configureCodexSkills(null)
      configureMuseSkills(null)
      configureAntigravitySkills(null)
      configureUserServers(null)
      skillScopePointers.close()
      configureSkillPointers(null)
      skillMaterializer.close()
      configureMaterializedSkills(null)
      configureCommandSkills(null)
      setAppSkillTools(null)
      storePush.close()
      computerRpc.close()
      computerSettings.close()
      computerHistoryRpc?.close()
      videoWatchers.close()
      computerBridge?.close()
      holds?.close()
      void previews?.close()
      videoRelay.shutdown()
      checkouts.stop()
      videoSockets.close()
      serverStreams.close()
      serversHost.close()
      videoPublisher.closeAll()
      videoPublishing.close()
      scheduler?.dispose()
      if (scheduler) setSessionTierGate(null)
      void computer?.service.close()
      void computerHistory?.close()
      awaySync.close()
      agySignIn.close()
      hostTools.close()
      agyUsage.close()
      uploads.close()
      sessionMover.close()
      relayServer.close()
      hostRelay.close()
      farLanes.close()
      macBridge.close()
      macPorts.shutdown()
      setLookPorts(null)
      portHost.shutdown()
      clearInterval(portSourceLook)
      portSource?.shutdown()
      threadPorts.close()
      portSweep.close()
      crossHostThreads.close()
      hostDevices.close()
      peerCalls.close()
      peers.close()
      m3a.accounts.stop()
      if (headroomRows) clearTimeout(headroomRows)
      headroom.flush()
      flushLaunchFacts()
      finishSavesNow()
      admission.stop()
      away.dispose()
      etas.dispose()
      offGateRuns()
      setEtas(null)
      clearInterval(runPlanTick)
      runPlans.close()
      for (const timer of runPlanPokes.values()) clearTimeout(timer)
      offRunPlanMeta()
      offRunPlanBatch()
      offRunPlanRemoved()
      offRunPlanHeard()
      setRunPlans(null)
      runWatch.dispose()
      heldUpdates.close()
      reviewPins.dispose()
      reviewsEngine.dispose()
      setReviews(null)
      setOpenReviewCheck(null)
      reviewsLists.close()
      reviewStore.dispose()
      await registry.close()
      offCheckpointEdits()
      closeWarmPools()
      await closeAllWatchers()
      await closeAllLiveWatchers()
      stopAllLsp()
      stopAllDap()
      killTrackedChildren()
      for (const wss of servers) for (const client of wss.clients) client.terminate()
      for (const wss of servers) {
        await new Promise<void>((resolve, reject) => wss.close((error) => (error ? reject(error) : resolve())))
      }
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      // Workers go first: the writer's close() runs the last checkpoint and
      // deletes the WAL only when it is the last connection.
      await reader.stop()
      await checkpointWorker.stop()
      registry.flushFolds()
      store.flushEvents()
      db.close()
    }
  }
}
