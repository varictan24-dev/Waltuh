import { GoogleGenAI, Modality } from "@google/genai";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { drugRecords, queryExamples, type DrugRecord } from "./data/mockData";
import { buildDriverInsights, buildPredictionTimeline, type StageScore } from "./lib/scoring";

const fmtPercent = (value: number) => `${Math.round(value * 100)}%`;
const fmtDateTime = (value: string) => new Date(value).toLocaleString();
const formatList = (values: string[]) => (values.length > 0 ? values.join(", ") : "None");
const formatPredictionValue = (prediction?: StageScore) => {
  if (!prediction) return "N/A";
  if (prediction.status === "completed") return "Completed";
  return prediction.probability === null ? "N/A" : fmtPercent(prediction.probability);
};
const formatPredictionConfidence = (prediction: StageScore) => {
  if (prediction.status === "completed" || !prediction.confidenceInterval) return "Completed";
  return `CI ${fmtPercent(prediction.confidenceInterval[0])} to ${fmtPercent(prediction.confidenceInterval[1])}`;
};
const scoreForSort = (prediction?: StageScore) => {
  if (!prediction) return 0;
  if (prediction.status === "completed") return 1;
  return prediction.probability ?? 0;
};

type AudienceKey = "public" | "healthcare" | "pharma";
type HorizonKey = "current" | "future";
type OpenAILifeStatus = "offline" | "ready" | "connecting" | "connected" | "responding";

type HealthState = {
  tinyfishConfigured: boolean;
  convexConfigured: boolean;
  geminiConfigured: boolean;
  geminiLiveModel: string;
  geminiTtsModel: string;
  geminiVoice: string;
  cliInstalled: boolean;
  commonDrugQueries: string[];
  sources: Array<{ id: string; label: string; url: string }>;
};

type SyncRun = {
  _id?: string;
  drugSlug?: string;
  query?: string;
  generatedAt?: string;
  sourceId: string;
  sourceLabel: string;
  sourceType: DrugRecord["claims"][number]["sourceType"] | string;
  runId: string | null;
  status: string;
  steps: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  citationUrl?: string | null;
  citationLabel?: string | null;
};

type SyncResponse = {
  query: string;
  generatedAt: string;
  record: DrugRecord & { slug?: string };
  runs: SyncRun[];
};

type SearchRecord = Omit<DrugRecord, "id"> & {
  id: string;
  _id?: string;
  slug: string;
  generatedAt?: string;
  updatedAt?: number;
  sourceCount?: number;
  query?: string;
};

type OpenAILifeMessage = {
  role: "user" | "assistant";
  text: string;
};

type OpenAILifeResponse = {
  token: string;
  model: string;
  voice: string;
  expiresAt: string;
  newSessionExpiresAt: string;
};

type KnownProfile = {
  aliases: string[];
  brandName: string;
  administration: string;
  dosageInformation: string;
  strength: string;
  formulationType: string;
  sideEffects: string[];
};

const knownProfiles: KnownProfile[] = [
  {
    aliases: ["alogliptin plus metformin", "alogliptin metformin", "kazano", "am7d"],
    brandName: "Kazano",
    administration: "Oral tablets taken with meals",
    dosageInformation: "Typically dosed twice daily with food using the matched alogliptin and metformin tablet strength.",
    strength: "12.5 mg/500 mg or 12.5 mg/1000 mg tablets",
    formulationType: "Film-coated combination tablet",
    sideEffects: ["Diarrhea", "Nausea", "Upper respiratory tract infection", "Headache"]
  },
  {
    aliases: ["oral semaglutide", "rybelsus", "oasis"],
    brandName: "Rybelsus",
    administration: "Oral tablet",
    dosageInformation: "Usually started at 3 mg once daily, then escalated to 7 mg or 14 mg once daily; obesity-study programs may evaluate higher oral doses.",
    strength: "3 mg, 7 mg, and 14 mg tablets; late-stage obesity studies have evaluated 25 mg and 50 mg oral doses",
    formulationType: "Oral tablet",
    sideEffects: ["Nausea", "Vomiting", "Diarrhea", "Abdominal pain"]
  },
  {
    aliases: ["semaglutide", "wegovy", "ozempic", "step"],
    brandName: "Wegovy",
    administration: "Subcutaneous injection once weekly",
    dosageInformation: "Dose-escalated weekly regimen that typically advances to a 2.4 mg maintenance dose for chronic weight management.",
    strength: "Single-dose pens delivering 0.25 mg, 0.5 mg, 1 mg, 1.7 mg, or 2.4 mg",
    formulationType: "Prefilled single-dose injection pen",
    sideEffects: ["Nausea", "Vomiting", "Diarrhea", "Constipation"]
  },
  {
    aliases: ["pembrolizumab", "keytruda", "keynote", "pd-1 inhibitor", "pd 1 inhibitor", "pd-1 antagonist", "pd 1 antagonist"],
    brandName: "Keytruda",
    administration: "Intravenous infusion",
    dosageInformation: "Common adult schedules are 200 mg every 3 weeks or 400 mg every 6 weeks, depending on indication and regimen.",
    strength: "100 mg/4 mL (25 mg/mL)",
    formulationType: "Single-dose vial for IV infusion",
    sideEffects: ["Fatigue", "Rash", "Diarrhea", "Immune-mediated hepatitis"]
  },
  {
    aliases: ["metformin", "glucophage", "biguanide", "ampk activator"],
    brandName: "Glucophage",
    administration: "Oral tablet taken with meals",
    dosageInformation: "Usually started at 500 mg once or twice daily and titrated as tolerated; extended-release forms are often dosed once daily.",
    strength: "500 mg, 850 mg, and 1000 mg tablets",
    formulationType: "Immediate-release or extended-release tablet",
    sideEffects: ["Diarrhea", "Nausea", "Abdominal discomfort", "Metallic taste"]
  }
];

const missingProfilePattern = /(not available|not yet resolved|unknown|null|n\/a)/i;

function normalizeProfileText(value: string | undefined | null) {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function isMissingProfileValue(value: string | undefined | null) {
  const normalized = normalizeProfileText(value);
  return !normalized || missingProfilePattern.test(normalized);
}

function areMissingSideEffects(values: string[] | undefined) {
  return !values?.length || values.every((value) => isMissingProfileValue(value));
}

function findKnownProfile(record: Pick<SearchRecord, "name" | "slug" | "mechanism" | "indication" | "sponsor" | "relationships">) {
  const haystack = normalizeProfileText(
    [
      record.name,
      record.slug,
      record.mechanism,
      record.indication,
      record.sponsor,
      ...(record.relationships ?? []).flatMap((relationship) => [relationship.from, relationship.to, relationship.relation])
    ].join(" ")
  );

  return knownProfiles.find((profile) =>
    profile.aliases.some((alias) => haystack.includes(normalizeProfileText(alias)))
  );
}

function withProfileDefaults(record: SearchRecord): SearchRecord {
  const enrichment = findKnownProfile(record);

  return {
    ...record,
    brandName: isMissingProfileValue(record.brandName) ? enrichment?.brandName ?? record.name : record.brandName,
    administration: isMissingProfileValue(record.administration)
      ? enrichment?.administration ?? "Administration unavailable from current sources"
      : record.administration,
    dosageInformation: isMissingProfileValue(record.dosageInformation)
      ? enrichment?.dosageInformation ?? "Dosage information unavailable from current sources"
      : record.dosageInformation,
    strength: isMissingProfileValue(record.strength)
      ? enrichment?.strength ?? "Strength unavailable from current sources"
      : record.strength,
    formulationType: isMissingProfileValue(record.formulationType)
      ? enrichment?.formulationType ?? "Formulation unavailable from current sources"
      : record.formulationType,
    sideEffects: areMissingSideEffects(record.sideEffects)
      ? enrichment?.sideEffects ?? ["Side effects unavailable from current sources"]
      : record.sideEffects
  };
}

type ClaimRecord = SearchRecord["claims"][number];

const stageCitationFields: Record<StageScore["stage"], ClaimRecord["field"][]> = {
  "Phase 1": ["safety", "biomarker", "regulatory"],
  "Phase 2": ["efficacy", "safety", "biomarker"],
  "Phase 3": ["efficacy", "safety", "regulatory"],
  Approval: ["regulatory", "efficacy", "safety"],
  Launch: ["regulatory", "safety", "efficacy"]
};

function sortClaimsByRecency(claims: ClaimRecord[]) {
  return [...claims].sort((left, right) => {
    const timeDiff = new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime();
    if (timeDiff !== 0) return timeDiff;
    return right.evidenceLevel - left.evidenceLevel;
  });
}

function getRecentClaims(claims: ClaimRecord[], limit = 5) {
  const seen = new Set<string>();
  return sortClaimsByRecency(claims).filter((claim) => {
    const key = `${claim.source}|${claim.url}|${claim.claim}`;
    if (!claim.url || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit);
}

function getForecastCitations(record: SearchRecord, stage: StageScore["stage"], limit = 2) {
  const relevantFields = stageCitationFields[stage];
  const claims = getRecentClaims(record.claims, 10);
  const matched = claims.filter((claim) => relevantFields.includes(claim.field));
  return (matched.length > 0 ? matched : claims).slice(0, limit);
}

function buildSourceCitationUrl(sourceId: string, query: string) {
  const encoded = encodeURIComponent(query);
  if (sourceId === "clinicaltrials") return `https://clinicaltrials.gov/search?term=${encoded}`;
  if (sourceId === "pubmed") return `https://pubmed.ncbi.nlm.nih.gov/?term=${encoded}`;
  if (sourceId === "fda") return `https://www.fda.gov/search?s=${encoded}`;
  return `https://www.google.com/search?q=${encoded}`;
}

function getRunCitation(record: SearchRecord, run: SyncRun) {
  if (run.citationUrl) {
    return {
      url: run.citationUrl,
      label: run.citationLabel || `Open ${run.sourceLabel} citation`
    };
  }

  const query = run.query || record.name;
  const matchedClaim = getRecentClaims(record.claims, 20).find(
    (claim) => claim.source === run.sourceLabel || claim.sourceType === run.sourceType
  );

  if (matchedClaim?.url) {
    return {
      url: matchedClaim.url,
      label: `${matchedClaim.source} citation`
    };
  }

  return {
    url: buildSourceCitationUrl(run.sourceId, query),
    label: `${run.sourceLabel} source search`
  };
}

function getRunStatusLabel(run: SyncRun) {
  if (run.status === "COMPLETED" && run.finishedAt) return `Completed ${fmtDateTime(run.finishedAt)}`;
  if (run.status === "COMPLETED") return "Completed";
  if (run.status === "FAILED" && run.error) return `Failed: ${run.error}`;
  if (run.status === "FAILED") return "Failed";
  if (run.startedAt) return `Started ${fmtDateTime(run.startedAt)}`;
  return run.status;
}

const sourceBadgeClass: Record<string, string> = {
  Registry: "badge badge-blue",
  Publication: "badge badge-amber",
  Regulator: "badge badge-green",
  Database: "badge badge-slate"
};

const audienceMeta: Array<{ key: AudienceKey; label: string; description: string }> = [
  {
    key: "public",
    label: "Public",
    description: "Accessible medicine profiles, what is available today, and what is coming next."
  },
  {
    key: "healthcare",
    label: "Healthcare Professionals",
    description: "Clinical context, stage forecasts, and practical program summaries."
  },
  {
    key: "pharma",
    label: "Pharmaceutical Companies",
    description: "Portfolio monitoring, competitive intelligence, and ingestion run tracking."
  }
];

const horizonMeta: Array<{ key: HorizonKey; label: string; description: string }> = [
  {
    key: "current",
    label: "Current Drugs ✅",
    description: "Approved or launch-stage programs ready for real-world adoption."
  },
  {
    key: "future",
    label: "Drugs Under Development 🔮",
    description: "Programs still advancing through clinical and regulatory milestones."
  }
];

const openAILifeStatusCopy: Record<OpenAILifeStatus, string> = {
  offline: "Walter needs a GEMINI_API_KEY",
  ready: "Walter is ready",
  connecting: "Connecting Walter...",
  connected: "Walter is connected",
  responding: "Walter is responding..."
};

function isCurrentStage(stage: string) {
  return stage === "Approval" || stage === "Launch";
}

function buildAudioSummary(record: SearchRecord, predictions: StageScore[], insights: Array<{ detail: string }>) {
  const nextMilestones = predictions
    .filter((prediction) => prediction.status === "estimated")
    .slice(0, 2)
    .map((prediction) => `${prediction.stage} is forecast at ${formatPredictionValue(prediction)}`)
    .join(". ");

  return [
    `${record.name} is a ${record.modality} program for ${record.indication}.`,
    `Its brand name is ${record.brandName}, and it is currently in ${record.stage} with sponsor ${record.sponsor}.`,
    `It is administered by ${record.administration}.`,
    `The current dosage information is ${record.dosageInformation}.`,
    `Its mechanism is ${record.mechanism}.`,
    insights[0]?.detail ?? "Walter has not highlighted a top driver yet.",
    nextMilestones || `${record.name} has already cleared its key visible milestones.`
  ].join(" ");
}

function buildGeminiLiveSystemInstruction(record: SearchRecord, predictions: StageScore[], insights: Array<{ detail: string }>) {
  const forecastLines = predictions
    .map((prediction) => `- ${prediction.stage}: ${formatPredictionValue(prediction)} (${prediction.rationale})`)
    .join("\n");

  const driverLines = insights.map((insight) => `- ${insight.detail}`).join("\n");

  return [
    `You are Gemini Live inside Walter Analytics.`,
    `Answer questions using only the structured drug context below.`,
    `If something is not present in the context, say that Walter does not currently have it.`,
    `Keep answers concise, useful, and specific to the selected drug.`,
    "",
    `Drug: ${record.name}`,
    `Brand name: ${record.brandName}`,
    `Sponsor: ${record.sponsor}`,
    `Indication: ${record.indication}`,
    `Mechanism: ${record.mechanism}`,
    `Therapeutic area: ${record.therapeuticArea}`,
    `Current stage: ${record.stage}`,
    `Administration: ${record.administration}`,
    `Dosage information: ${record.dosageInformation}`,
    `Strength: ${record.strength}`,
    `Formulation type: ${record.formulationType}`,
    `Side effects: ${formatList(record.sideEffects)}`,
    `Designations: ${record.designations.join(", ") || "None"}`,
    `Safety signal: ${record.safetySignal}`,
    `Sample size: ${record.sampleSize}`,
    `Novelty score: ${record.noveltyScore}/100`,
    "",
    "Forecasts:",
    forecastLines,
    "",
    "Key drivers:",
    driverLines || "- No driver insights are available yet."
  ].join("\n");
}

function buildSuggestedPrompts(record: SearchRecord) {
  return [
    `What matters most about ${record.name}?`,
    `What are the biggest risks for ${record.name}?`,
    `How likely is ${record.name} to reach launch?`
  ];
}

function mergeTranscriptText(previous: string, incoming: string) {
  const next = incoming.trim();
  if (!next) return previous;
  if (!previous) return next;
  if (next === previous) return previous;
  if (next.startsWith(previous)) return next;
  if (previous.startsWith(next)) return previous;
  return `${previous} ${next}`.replace(/\s+/g, " ").trim();
}

function base64ToUint8Array(value: string) {
  const binary = window.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function pcm16ToFloat32(bytes: Uint8Array) {
  const samples = Math.floor(bytes.byteLength / 2);
  const floats = new Float32Array(samples);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (let index = 0; index < samples; index += 1) {
    floats[index] = view.getInt16(index * 2, true) / 32768;
  }

  return floats;
}

function float32ToPcm16(channelData: Float32Array) {
  const buffer = new ArrayBuffer(channelData.length * 2);
  const view = new DataView(buffer);

  for (let index = 0; index < channelData.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, channelData[index]));
    view.setInt16(index * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
  }

  return buffer;
}

function App() {
  const [selectedSlug, setSelectedSlug] = useState(drugRecords[0].id);
  const [activeAudience, setActiveAudience] = useState<AudienceKey>("public");
  const [activeHorizon, setActiveHorizon] = useState<HorizonKey>("future");
  const [query, setQuery] = useState(drugRecords[0].name);
  const [searchTerm, setSearchTerm] = useState("");
  const [health, setHealth] = useState<HealthState | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);
  const [syncResponse, setSyncResponse] = useState<SyncResponse | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [openAILifeStatus, setOpenAILifeStatus] = useState<OpenAILifeStatus>("offline");
  const [openAILifeQuestion, setOpenAILifeQuestion] = useState("");
  const [openAILifeMessages, setOpenAILifeMessages] = useState<OpenAILifeMessage[]>([]);
  const [openAILifeError, setOpenAILifeError] = useState<string | null>(null);
  const [isVoiceInputActive, setIsVoiceInputActive] = useState(false);

  const summaryAudioRef = useRef<HTMLAudioElement | null>(null);
  const summaryAudioUrlRef = useRef<string | null>(null);
  const summaryAudioAbortRef = useRef<AbortController | null>(null);
  const geminiSessionRef = useRef<any>(null);
  const geminiSessionPromiseRef = useRef<Promise<any> | null>(null);
  const livePlaybackContextRef = useRef<AudioContext | null>(null);
  const livePlaybackTimeRef = useRef(0);
  const livePlaybackSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const liveTranscriptRef = useRef({
    userMessageIndex: null as number | null,
    assistantMessageIndex: null as number | null,
    userText: "",
    assistantText: ""
  });
  const micStreamRef = useRef<MediaStream | null>(null);
  const micContextRef = useRef<AudioContext | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const micMuteRef = useRef<GainNode | null>(null);

  const overview = useQuery(api.drugs.overview, {});
  const convexRecords = useQuery(api.drugs.list, { search: searchTerm.trim() || undefined }) ?? [];
  const allConvexRecords = useQuery(api.drugs.list, { search: undefined }) ?? [];
  const persistedRuns = useQuery(api.drugs.listRuns, { limit: 40 }) ?? [];

  useEffect(() => {
    void fetch("/api/health")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Failed to load health state.");
        }
        return (await response.json()) as HealthState;
      })
      .then((payload) => {
        setHealth(payload);
        setOpenAILifeStatus(payload.geminiConfigured ? "ready" : "offline");
      })
      .catch(() => setHealth(null));
  }, []);

  const fallbackRecords: SearchRecord[] = useMemo(
    () =>
      drugRecords.map((record) =>
        withProfileDefaults({
          ...record,
          slug: record.id,
          generatedAt: undefined,
          sourceCount: record.claims.length,
          query: record.name
        })
      ),
    []
  );

  const records: SearchRecord[] = useMemo(() => {
    if (allConvexRecords.length === 0) {
      const term = searchTerm.trim().toLowerCase();
      if (!term) {
        return fallbackRecords;
      }

      return fallbackRecords.filter((record) =>
        [record.name, record.sponsor, record.indication, record.therapeuticArea]
          .join(" ")
          .toLowerCase()
          .includes(term)
      );
    }

    return (convexRecords as Array<Record<string, unknown>>).map((record) =>
      withProfileDefaults({ ...(record as SearchRecord), id: String(record.slug) })
    );
  }, [allConvexRecords.length, convexRecords, fallbackRecords, searchTerm]);

  const currentRecords = useMemo(() => records.filter((record) => isCurrentStage(record.stage)), [records]);
  const futureRecords = useMemo(() => records.filter((record) => !isCurrentStage(record.stage)), [records]);

  const visibleRecords = useMemo(
    () => (activeHorizon === "current" ? currentRecords : futureRecords),
    [activeHorizon, currentRecords, futureRecords]
  );

  useEffect(() => {
    if (visibleRecords.some((record) => record.slug === selectedSlug)) {
      return;
    }

    const nextRecord = visibleRecords[0] ?? records[0] ?? fallbackRecords[0];
    if (nextRecord) {
      setSelectedSlug(nextRecord.slug);
    }
  }, [visibleRecords, records, fallbackRecords, selectedSlug]);

  const selectedDrug = useMemo(
    () =>
      visibleRecords.find((record) => record.slug === selectedSlug) ??
      records.find((record) => record.slug === selectedSlug) ??
      visibleRecords[0] ??
      records[0] ??
      fallbackRecords[0],
    [visibleRecords, records, selectedSlug, fallbackRecords]
  );

  const predictions = useMemo(() => buildPredictionTimeline(selectedDrug), [selectedDrug]);
  const insights = useMemo(() => buildDriverInsights(selectedDrug), [selectedDrug]);

  const similarPrograms = useMemo(
    () =>
      records
        .filter(
          (record) =>
            record.slug !== selectedDrug.slug &&
            record.therapeuticArea === selectedDrug.therapeuticArea
        )
        .map((record) => ({
          record,
          stageScore: buildPredictionTimeline(record).find((item) => item.stage === "Phase 3"),
          score: scoreForSort(buildPredictionTimeline(record).find((item) => item.stage === "Phase 3"))
        }))
        .sort((left, right) => right.score - left.score),
    [records, selectedDrug]
  );

  const selectedStageScore = predictions.find((item) => item.stage === selectedDrug.stage);
  const selectedRuns = persistedRuns.filter((run) => run.drugSlug === selectedDrug.slug || run.query === selectedDrug.name);
  const audioSummary = useMemo(() => buildAudioSummary(selectedDrug, predictions, insights), [selectedDrug, predictions, insights]);
  const suggestedPrompts = useMemo(() => buildSuggestedPrompts(selectedDrug), [selectedDrug]);

  useEffect(() => {
    setOpenAILifeQuestion(`What matters most about ${selectedDrug.name}?`);
    setOpenAILifeMessages([]);
    setOpenAILifeError(null);
    resetStreamingTranscript();
    stopSummaryAudio();
    stopVoiceInput();
    clearLivePlayback();
    if (geminiSessionRef.current) {
      geminiSessionRef.current.close();
      geminiSessionRef.current = null;
    }
    geminiSessionPromiseRef.current = null;
    setOpenAILifeStatus(health?.geminiConfigured ? "ready" : "offline");
  }, [selectedDrug.slug, health?.geminiConfigured]);

  useEffect(() => {
    return () => {
      stopSummaryAudio();
      stopVoiceInput();
      clearLivePlayback();
      if (geminiSessionRef.current) {
        geminiSessionRef.current.close();
      }
    };
  }, []);

  async function handleSync(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      setSyncError("Enter a drug, sponsor, target, or indication to search.");
      return;
    }

    setIsSyncing(true);
    setSyncError(null);
    setSeedMessage(null);

    try {
      const response = await fetch("/api/live-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: trimmedQuery })
      });

      const payload = (await response.json()) as SyncResponse | { error?: string };
      if (!response.ok || !("record" in payload)) {
        throw new Error(("error" in payload ? payload.error : undefined) ?? "TinyFish sync failed.");
      }

      setSyncResponse(payload);
      setSelectedSlug(payload.record.slug ?? payload.record.id);
      setActiveAudience("healthcare");
      setActiveHorizon(isCurrentStage(payload.record.stage) ? "current" : "future");
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : "TinyFish sync failed.");
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleSeedCommonDrugs() {
    setIsSeeding(true);
    setSyncError(null);
    setSeedMessage(null);

    try {
      const response = await fetch("/api/seed-common-drugs", { method: "POST" });
      const payload = (await response.json()) as { ok: boolean; seeded: number; results: Array<{ query: string; ok: boolean; error: string | null }> };
      if (!response.ok || !payload.ok) {
        throw new Error("Unable to seed common drugs from TinyFish.");
      }

      setSeedMessage(`Seeded ${payload.seeded} common drugs into Convex.`);
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : "Seeding failed.");
    } finally {
      setIsSeeding(false);
    }
  }

  function stopSummaryAudio() {
    summaryAudioAbortRef.current?.abort();
    summaryAudioAbortRef.current = null;

    if (summaryAudioRef.current) {
      summaryAudioRef.current.pause();
      summaryAudioRef.current.currentTime = 0;
      summaryAudioRef.current.src = "";
      summaryAudioRef.current = null;
    }

    if (summaryAudioUrlRef.current) {
      URL.revokeObjectURL(summaryAudioUrlRef.current);
      summaryAudioUrlRef.current = null;
    }

    setIsSpeaking(false);
    setIsGeneratingAudio(false);
  }

  function clearLivePlayback() {
    livePlaybackSourcesRef.current.forEach((source) => {
      try {
        source.stop();
      } catch {
        // Ignore playback teardown races.
      }
      source.disconnect();
    });
    livePlaybackSourcesRef.current.clear();
    livePlaybackTimeRef.current = 0;

    if (livePlaybackContextRef.current) {
      void livePlaybackContextRef.current.close();
      livePlaybackContextRef.current = null;
    }
  }

  function stopVoiceInput(sendAudioStreamEnd = true) {
    const session = geminiSessionRef.current;
    if (sendAudioStreamEnd && session) {
      try {
        session.sendRealtimeInput({ audioStreamEnd: true });
      } catch {
        // Ignore teardown races while closing the session.
      }
    }

    micProcessorRef.current?.disconnect();
    micSourceRef.current?.disconnect();
    micMuteRef.current?.disconnect();
    micStreamRef.current?.getTracks().forEach((track) => track.stop());

    if (micContextRef.current) {
      void micContextRef.current.close();
    }

    micProcessorRef.current = null;
    micSourceRef.current = null;
    micMuteRef.current = null;
    micStreamRef.current = null;
    micContextRef.current = null;
    setIsVoiceInputActive(false);
  }

  async function ensureLivePlaybackContext() {
    const AudioContextCtor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) {
      throw new Error("Gemini audio playback is not supported in this browser.");
    }

    if (!livePlaybackContextRef.current || livePlaybackContextRef.current.state === "closed") {
      livePlaybackContextRef.current = new AudioContextCtor();
      livePlaybackTimeRef.current = 0;
    }

    if (livePlaybackContextRef.current.state === "suspended") {
      await livePlaybackContextRef.current.resume();
    }

    return livePlaybackContextRef.current;
  }

  function syncTranscript(role: OpenAILifeMessage["role"], text: string) {
    const refKey = role === "user" ? "userMessageIndex" : "assistantMessageIndex";
    const textKey = role === "user" ? "userText" : "assistantText";

    setOpenAILifeMessages((current) => {
      const next = [...current];
      const existingIndex = liveTranscriptRef.current[refKey];
      const mergedText = mergeTranscriptText(liveTranscriptRef.current[textKey], text);

      liveTranscriptRef.current[textKey] = mergedText;

      if (existingIndex === null || !next[existingIndex] || next[existingIndex].role !== role) {
        next.push({ role, text: mergedText });
        liveTranscriptRef.current[refKey] = next.length - 1;
      } else {
        next[existingIndex] = { ...next[existingIndex], text: mergedText };
      }

      return next;
    });
  }

  function resetStreamingTranscript(role?: OpenAILifeMessage["role"]) {
    if (!role || role === "user") {
      liveTranscriptRef.current.userMessageIndex = null;
      liveTranscriptRef.current.userText = "";
    }
    if (!role || role === "assistant") {
      liveTranscriptRef.current.assistantMessageIndex = null;
      liveTranscriptRef.current.assistantText = "";
    }
  }

  async function playGeminiAudioChunk(base64Audio: string) {
    const context = await ensureLivePlaybackContext();
    const pcmBytes = base64ToUint8Array(base64Audio);
    const samples = pcm16ToFloat32(pcmBytes);
    const buffer = context.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples, 0);

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    livePlaybackSourcesRef.current.add(source);

    const startTime = Math.max(context.currentTime + 0.05, livePlaybackTimeRef.current);
    source.start(startTime);
    livePlaybackTimeRef.current = startTime + buffer.duration;

    source.onended = () => {
      livePlaybackSourcesRef.current.delete(source);
    };
  }

  async function handleToggleAudioSummary() {
    if (isSpeaking || isGeneratingAudio) {
      stopSummaryAudio();
      return;
    }

    try {
      stopVoiceInput();
      clearLivePlayback();
      setAudioError(null);
      setIsGeneratingAudio(true);

      const controller = new AbortController();
      summaryAudioAbortRef.current = controller;

      const response = await fetch("/api/gemini-audio-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: audioSummary }),
        signal: controller.signal
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? "Gemini audio generation failed.");
      }

      const audioBlob = await response.blob();
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      summaryAudioRef.current = audio;
      summaryAudioUrlRef.current = audioUrl;

      audio.onended = () => {
        stopSummaryAudio();
      };

      audio.onerror = () => {
        stopSummaryAudio();
        setAudioError("Gemini could not play the generated audio summary.");
      };

      await audio.play();
      setIsSpeaking(true);
    } catch (error) {
      stopSummaryAudio();
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setAudioError(error instanceof Error ? error.message : "Gemini audio generation failed.");
    } finally {
      summaryAudioAbortRef.current = null;
      setIsGeneratingAudio(false);
    }
  }

  async function ensureGeminiSession() {
    if (!health?.geminiConfigured) {
      throw new Error("Set GEMINI_API_KEY in .env to enable Walter.");
    }

    if (geminiSessionRef.current) {
      return geminiSessionRef.current;
    }

    if (geminiSessionPromiseRef.current) {
      return geminiSessionPromiseRef.current;
    }

    setOpenAILifeStatus("connecting");
    setOpenAILifeError(null);

    const promise = (async () => {
      const response = await fetch("/api/gemini-live/token", { method: "POST" });
      const payload = (await response.json()) as OpenAILifeResponse | { error?: string };
      if (!response.ok || !("token" in payload)) {
        throw new Error(("error" in payload ? payload.error : undefined) ?? "Walter token request failed.");
      }

      await ensureLivePlaybackContext();

      const ai = new GoogleGenAI({
        apiKey: payload.token,
        httpOptions: { apiVersion: "v1alpha" }
      });

      const session = await ai.live.connect({
        model: payload.model,
        config: {
          responseModalities: [Modality.AUDIO],
          temperature: 0.4,
          maxOutputTokens: 512,
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: payload.voice
              }
            }
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          sessionResumption: {},
          systemInstruction: {
            parts: [{ text: buildGeminiLiveSystemInstruction(selectedDrug, predictions, insights) }]
          }
        },
        callbacks: {
          onopen: () => {
            setOpenAILifeStatus("connected");
          },
          onclose: () => {
            stopVoiceInput(false);
            clearLivePlayback();
            geminiSessionRef.current = null;
            geminiSessionPromiseRef.current = null;
            resetStreamingTranscript();
            setOpenAILifeStatus(health?.geminiConfigured ? "ready" : "offline");
          },
          onerror: () => {
            stopVoiceInput(false);
            clearLivePlayback();
            geminiSessionRef.current = null;
            geminiSessionPromiseRef.current = null;
            resetStreamingTranscript();
            setOpenAILifeStatus(health?.geminiConfigured ? "ready" : "offline");
            setOpenAILifeError("Walter connection failed. Check your API key and try again.");
          },
          onmessage: (message: any) => {
            const inputTranscript = message.serverContent?.inputTranscription?.text?.trim();
            if (inputTranscript) {
              syncTranscript("user", inputTranscript);
              setOpenAILifeStatus("responding");
            }

            const outputTranscript = message.serverContent?.outputTranscription?.text?.trim();
            if (outputTranscript) {
              syncTranscript("assistant", outputTranscript);
            }

            if (typeof message.data === "string" && message.data.length > 0) {
              void playGeminiAudioChunk(message.data).catch(() => {
                setOpenAILifeError("Walter returned audio that could not be played.");
              });
            }

            if (message.serverContent?.interrupted) {
              clearLivePlayback();
              resetStreamingTranscript("assistant");
            }

            if (message.serverContent?.turnComplete) {
              resetStreamingTranscript();
              setOpenAILifeStatus("connected");
            }
          }
        }
      });

      geminiSessionRef.current = session;
      return session;
    })();

    geminiSessionPromiseRef.current = promise;

    try {
      return await promise;
    } finally {
      if (!geminiSessionRef.current) {
        geminiSessionPromiseRef.current = null;
      }
    }
  }

  async function handleOpenAILifeAsk(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const trimmedQuestion = openAILifeQuestion.trim();
    if (!trimmedQuestion) {
      setOpenAILifeError("Enter a drug question for Walter.");
      return;
    }

    try {
      stopSummaryAudio();
      const session = await ensureGeminiSession();
      setOpenAILifeError(null);
      setOpenAILifeStatus("responding");
      resetStreamingTranscript("assistant");
      setOpenAILifeMessages((current) => [...current, { role: "user", text: trimmedQuestion }]);
      session.sendClientContent({
        turns: [
          {
            role: "user",
            parts: [{ text: trimmedQuestion }]
          }
        ],
        turnComplete: true
      });
      setOpenAILifeQuestion("");
    } catch (error) {
      setOpenAILifeStatus(health?.geminiConfigured ? "ready" : "offline");
      setOpenAILifeError(error instanceof Error ? error.message : "Walter request failed.");
    }
  }

  async function handleToggleVoiceInput() {
    if (isVoiceInputActive) {
      stopVoiceInput();
      setOpenAILifeStatus("connected");
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setOpenAILifeError("Voice input is not supported in this browser.");
      return;
    }

    try {
      stopSummaryAudio();
      const session = await ensureGeminiSession();
      const AudioContextCtor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextCtor) {
        throw new Error("Voice input is not supported in this browser.");
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      const context = new AudioContextCtor();
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(2048, 1, 1);
      const mute = context.createGain();
      mute.gain.value = 0;

      processor.onaudioprocess = (captureEvent) => {
        const activeSession = geminiSessionRef.current ?? session;
        if (!activeSession) {
          return;
        }

        const audioBuffer = float32ToPcm16(captureEvent.inputBuffer.getChannelData(0));
        activeSession.sendRealtimeInput({
          audio: new Blob([audioBuffer], { type: `audio/pcm;rate=${Math.round(context.sampleRate)}` })
        });
      };

      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);
      await context.resume();

      micStreamRef.current = stream;
      micContextRef.current = context;
      micSourceRef.current = source;
      micProcessorRef.current = processor;
      micMuteRef.current = mute;
      setOpenAILifeError(null);
      setIsVoiceInputActive(true);
      setOpenAILifeStatus("connected");
    } catch (error) {
      stopVoiceInput(false);
      setOpenAILifeError(error instanceof Error ? error.message : "Walter voice capture failed.");
      setOpenAILifeStatus(health?.geminiConfigured ? "ready" : "offline");
    }
  }

  return (
    <div className="app-shell">
      <div className="hero-backdrop" />
      <header className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Walter Analytics ✨</p>
          <h1>Drug intelligence for every audience</h1>
          <p className="hero-text">
            Explore the same live TinyFish and Convex dataset through audience-specific workspaces, then tap a drug,
            hear its summary out loud, and ask Walter follow-up questions with text or voice in context. ✨
          </p>
          <div className="hero-actions">
            <a className="primary-button" href="#workspace">
              Open the workspace 🚀
            </a>
            <span className="muted-note">
              Walter brings forecasting, searchable drug profiles, and focused workflows into every workspace.
            </span>
          </div>
        </div>

        <div className="hero-stats">
          <StatCard
            label="Stored drugs"
            value={String(overview?.drugCount ?? allConvexRecords.length ?? 0)}
            detail="Convex-backed records available in the searchable workspace"
          />
          <StatCard
            label="Graph view"
            value="Live"
            detail="Visualize relationships between the selected drug, trials, targets, and indications"
          />
        </div>
      </header>

      <main className="workspace" id="workspace">
        <section className="panel panel-large sync-panel">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">Live ingestion</p>
              <h2>Sync or seed pharmaceutical programs 🧬</h2>
            </div>
            <div className="query-strip">
              {(health?.commonDrugQueries ?? queryExamples).map((example) => (
                <button
                  key={example}
                  type="button"
                  className="query-pill query-pill-button"
                  onClick={() => setQuery(example)}
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          <form className="sync-form" onSubmit={handleSync}>
            <label className="sync-input-wrap">
              <span>Drug, sponsor, target, or indication</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Example: pembrolizumab in metastatic melanoma"
              />
            </label>
            <div className="sync-actions-grid">
              <button className="primary-button sync-button" type="submit" disabled={isSyncing}>
                {isSyncing ? "Running TinyFish..." : "Sync one drug 🚀"}
              </button>
              <button className="secondary-button" type="button" disabled={isSeeding} onClick={handleSeedCommonDrugs}>
                {isSeeding ? "Seeding common drugs..." : "Seed common drugs 🌱"}
              </button>
            </div>
          </form>

          <div className="sync-meta-grid">
            <article className="sync-meta-card">
              <strong>Graph view</strong>
              <p>{selectedDrug.relationships.length} connected entities are available for the selected drug.</p>
            </article>
            <article className="sync-meta-card">
              <strong>Database</strong>
              <p>{health?.convexConfigured ? "Convex local deployment is connected" : "Convex URL missing"}</p>
            </article>
            <article className="sync-meta-card">
              <strong>Recent result</strong>
              <p>{syncResponse ? `${syncResponse.record.name} synced at ${fmtDateTime(syncResponse.generatedAt)}` : "No ad hoc sync in this session yet"}</p>
            </article>
          </div>

          {syncError ? <p className="sync-error">{syncError}</p> : null}
          {seedMessage ? <p className="sync-success">{seedMessage}</p> : null}
        </section>

        <section className="tab-strip audience-tabs">
          {audienceMeta.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`tab-button tab-button-${tab.key} ${activeAudience === tab.key ? "tab-button-active" : ""}`}
              onClick={() => setActiveAudience(tab.key)}
            >
              <strong>{tab.label}</strong>
              <span>{tab.description}</span>
            </button>
          ))}
        </section>

        <section className="panel panel-large explorer-toolbar">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">Library controls</p>
              <h2>Search and switch horizons</h2>
            </div>
          </div>
          <div className="toolbar-grid">
            <div className="search-bar">
              <input
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Search by drug, sponsor, indication, or therapeutic area"
              />
            </div>
            <div className="segment-strip" role="tablist" aria-label="Drug horizon">
              {horizonMeta.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`segment-button ${activeHorizon === item.key ? "segment-button-active" : ""}`}
                  onClick={() => setActiveHorizon(item.key)}
                >
                  <strong>{item.label}</strong>
                  <span>{item.description}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="panel panel-large graph-main-panel">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">Graph view</p>
              <h2>Knowledge graph for {selectedDrug.name}</h2>
            </div>
            <span className="query-pill">{selectedDrug.relationships.length} connected entities</span>
          </div>
          <KnowledgeGraphVisualization selectedDrug={selectedDrug} />
        </section>

        {activeAudience === "public" ? (
          <>
            <section className="layout-grid layout-grid-overview">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Public dashboard</p>
                    <h2>Simple guidance for non-specialists</h2>
                  </div>
                </div>
                <div className="audience-summary-grid">
                  <article className="summary-card">
                    <strong>{visibleRecords.length}</strong>
                    <span>{activeHorizon === "current" ? "Current options in this view" : "Future programs in this view"}</span>
                  </article>
                  <article className="summary-card">
                    <strong>{selectedDrug.therapeuticArea}</strong>
                    <span>Main therapeutic area for the selected program</span>
                  </article>
                  <article className="summary-card">
                    <strong>{formatPredictionValue(selectedStageScore)}</strong>
                    <span>Current stage forecast or completion status</span>
                  </article>
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Plain-language notes</p>
                    <h2>What to know about {selectedDrug.name}</h2>
                  </div>
                </div>
                <div className="public-notes">
                  <article className="list-card">
                    <strong>What it is</strong>
                    <p>{selectedDrug.name} is a {selectedDrug.modality} program being studied for {selectedDrug.indication.toLowerCase()}.</p>
                  </article>
                  <article className="list-card">
                    <strong>Where it stands</strong>
                    <p>It is currently in {selectedDrug.stage}, which means it is {isCurrentStage(selectedDrug.stage) ? "close to or already entering real-world use" : "still moving through clinical development"}.</p>
                  </article>
                  <article className="list-card">
                    <strong>Why people are watching it</strong>
                    <p>{insights[0]?.detail ?? "Walter has not generated a top driver summary for this program yet."}</p>
                  </article>
                </div>
              </section>

              <section className="panel panel-span-2">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Drug library</p>
                    <h2>{activeHorizon === "current" ? "Current drugs" : "Future drugs"} for the public</h2>
                  </div>
                </div>
                <DrugGrid records={visibleRecords} selectedSlug={selectedDrug.slug} onSelect={setSelectedSlug} />
              </section>
            </section>

            <section className="layout-grid">
              <section className="panel">
                <DrugProfilePanel selectedDrug={selectedDrug} />
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Future outlook</p>
                    <h2>Stage-wise forecast</h2>
                  </div>
                </div>
                <PredictionTimeline predictions={predictions} />
              </section>

              <DrugAssistantPanel
                selectedDrug={selectedDrug}
                health={health}
                audioError={audioError}
                isSpeaking={isSpeaking}
                isGeneratingAudio={isGeneratingAudio}
                onToggleAudio={handleToggleAudioSummary}
                openAILifeStatus={openAILifeStatus}
                openAILifeQuestion={openAILifeQuestion}
                openAILifeMessages={openAILifeMessages}
                openAILifeError={openAILifeError}
                onOpenAILifeQuestionChange={setOpenAILifeQuestion}
                onOpenAILifeAsk={handleOpenAILifeAsk}
                isVoiceInputActive={isVoiceInputActive}
                onToggleVoiceInput={handleToggleVoiceInput}
                suggestedPrompts={suggestedPrompts}
              />
            </section>
          </>
        ) : null}

        {activeAudience === "healthcare" ? (
          <>
            <section className="panel panel-large">
              <div className="panel-heading">
                <div>
                  <p className="section-kicker">Clinical explorer</p>
                  <h2>{activeHorizon === "current" ? "Current therapies" : "Future therapies"} for healthcare professionals</h2>
                </div>
              </div>
              <DrugGrid records={visibleRecords} selectedSlug={selectedDrug.slug} onSelect={setSelectedSlug} />
            </section>

            <section className="layout-grid">
              <section className="panel">
                <DrugProfilePanel selectedDrug={selectedDrug} />
                <div className="metric-row">
                  <Metric label="Novelty score" value={selectedDrug.noveltyScore} suffix="/100" />
                  <Metric label="Sponsor history" value={Math.round(selectedDrug.sponsorSuccessRate * 100)} suffix="%" />
                  <Metric label="Endpoint strength" value={Math.round(selectedDrug.endpointStrength * 100)} suffix="%" />
                  <Metric label="Sample size" value={selectedDrug.sampleSize} suffix="" />
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Prediction engine</p>
                    <h2>Stage-wise success forecast</h2>
                  </div>
                </div>
                <PredictionTimeline predictions={predictions} record={selectedDrug} showCitations />
                <div className="drivers">
                  {insights.map((insight) => (
                    <article key={insight.label} className={`driver-card ${insight.effect}`}>
                      <h3>{insight.label}</h3>
                      <p>{insight.detail}</p>
                    </article>
                  ))}
                </div>
              </section>

              <DrugAssistantPanel
                selectedDrug={selectedDrug}
                health={health}
                audioError={audioError}
                isSpeaking={isSpeaking}
                isGeneratingAudio={isGeneratingAudio}
                onToggleAudio={handleToggleAudioSummary}
                openAILifeStatus={openAILifeStatus}
                openAILifeQuestion={openAILifeQuestion}
                openAILifeMessages={openAILifeMessages}
                openAILifeError={openAILifeError}
                onOpenAILifeQuestionChange={setOpenAILifeQuestion}
                onOpenAILifeAsk={handleOpenAILifeAsk}
                isVoiceInputActive={isVoiceInputActive}
                onToggleVoiceInput={handleToggleVoiceInput}
                suggestedPrompts={suggestedPrompts}
              />
            </section>
          </>
        ) : null}

        {activeAudience === "pharma" ? (
          <>
            <section className="layout-grid layout-grid-overview">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Company dashboard</p>
                    <h2>Portfolio snapshot</h2>
                  </div>
                </div>
                <div className="overview-stats-grid">
                  <Metric label="Drug records" value={overview?.drugCount ?? allConvexRecords.length} suffix="" />
                  <Metric label="Sync runs" value={overview?.runCount ?? persistedRuns.length} suffix="" />
                  <Metric label="Successful runs" value={overview?.successfulRuns ?? 0} suffix="" />
                  <Metric label="Therapeutic areas" value={overview?.therapeuticAreaCount ?? 0} suffix="" />
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Comparables</p>
                    <h2>Programs adjacent to {selectedDrug.name}</h2>
                  </div>
                </div>
                <div className="similar-list">
                  {similarPrograms.length === 0 ? (
                    <p className="empty-state">No comparable programs from the same therapeutic area are loaded in the current dataset.</p>
                  ) : (
                    similarPrograms.slice(0, 4).map(({ record, stageScore }) => (
                      <article key={record.slug} className="similar-card">
                        <div>
                          <h3>{record.name}</h3>
                          <p>{record.indication}</p>
                        </div>
                        <strong>{formatPredictionValue(stageScore)}</strong>
                      </article>
                    ))
                  )}
                </div>
              </section>

              <section className="panel panel-span-2">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Company explorer</p>
                    <h2>{activeHorizon === "current" ? "Current commercial assets" : "Future portfolio assets"}</h2>
                  </div>
                </div>
                <DrugGrid records={visibleRecords} selectedSlug={selectedDrug.slug} onSelect={setSelectedSlug} />
              </section>
            </section>

            <section className="layout-grid">
              <section className="panel">
                <DrugProfilePanel selectedDrug={selectedDrug} />
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Recent runs</p>
                    <h2>Ingestion history for {selectedDrug.name}</h2>
                  </div>
                </div>
                <div className="run-history-grid">
                  {selectedRuns.length === 0 ? (
                    <p className="empty-state">No TinyFish sync runs are stored for this program yet.</p>
                  ) : (
                    selectedRuns.slice(0, 6).map((run) => {
                      const citation = getRunCitation(selectedDrug, run);

                      return (
                        <article key={`${run._id}`} className="run-card">
                          <div className="run-topline">
                            <span className={sourceBadgeClass[run.sourceType] ?? "badge badge-slate"}>{run.sourceType}</span>
                            <span className={`status-pill ${run.status === "COMPLETED" ? "consensus" : "mixed"}`}>{run.status}</span>
                          </div>
                          <div className="run-heading">
                            <h3>{run.sourceLabel}</h3>
                            <a
                              href={citation.url}
                              target="_blank"
                              rel="noreferrer"
                              className="run-citation-link"
                            >
                              {citation.label}
                            </a>
                          </div>
                          <p>{run.query}</p>
                          <div className="run-meta">
                            <span>{getRunStatusLabel(run)}</span>
                            {run.startedAt ? <span>Started: {fmtDateTime(run.startedAt)}</span> : null}
                            {run.finishedAt ? <span>Finished: {fmtDateTime(run.finishedAt)}</span> : null}
                            {!run.finishedAt && run.generatedAt ? <span>Recorded: {fmtDateTime(run.generatedAt)}</span> : null}
                            <span>Steps: {run.steps}</span>
                            {run.runId ? <span>Run ID: {run.runId}</span> : null}
                          </div>
                          {run.error ? <p className="run-error">{run.error}</p> : null}
                        </article>
                      );
                    })
                  )}
                </div>
                <div className="recent-citations-block">
                  <div className="mini-heading">
                    <strong>Recent citation links</strong>
                    <span>Newest grounded evidence for {selectedDrug.name}</span>
                  </div>
                  <div className="recent-citation-list">
                    {getRecentClaims(selectedDrug.claims).map((claim) => (
                      <a
                        key={`${claim.source}-${claim.url}-${claim.timestamp}`}
                        className="recent-citation-item"
                        href={claim.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <strong>{claim.source}</strong>
                        <span>{claim.field} · {claim.timestamp}</span>
                      </a>
                    ))}
                  </div>
                </div>
              </section>

              <DrugAssistantPanel
                selectedDrug={selectedDrug}
                health={health}
                audioError={audioError}
                isSpeaking={isSpeaking}
                isGeneratingAudio={isGeneratingAudio}
                onToggleAudio={handleToggleAudioSummary}
                openAILifeStatus={openAILifeStatus}
                openAILifeQuestion={openAILifeQuestion}
                openAILifeMessages={openAILifeMessages}
                openAILifeError={openAILifeError}
                onOpenAILifeQuestionChange={setOpenAILifeQuestion}
                onOpenAILifeAsk={handleOpenAILifeAsk}
                isVoiceInputActive={isVoiceInputActive}
                onToggleVoiceInput={handleToggleVoiceInput}
                suggestedPrompts={suggestedPrompts}
              />
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}

function PredictionTimeline(props: { predictions: StageScore[]; record?: SearchRecord; showCitations?: boolean }) {
  return (
    <div className="timeline">
      {props.predictions.map((prediction) => {
        const citations = props.showCitations && props.record ? getForecastCitations(props.record, prediction.stage) : [];

        return (
          <div
            key={prediction.stage}
            className={`timeline-row ${prediction.status === "completed" ? "timeline-row-completed" : ""}`}
          >
            <div>
              <strong>{prediction.stage}</strong>
              <p>{formatPredictionConfidence(prediction)}</p>
            </div>
            <div className="timeline-content">
              {prediction.status === "estimated" && prediction.probability !== null ? (
                <div className="progress-wrap">
                  <div className="progress-bar">
                    <div className="progress-fill" style={{ width: `${Math.round(prediction.probability * 100)}%` }} />
                  </div>
                  <span>{fmtPercent(prediction.probability)}</span>
                </div>
              ) : (
                <div className="timeline-result">Completed</div>
              )}
              <p className="timeline-explanation">{prediction.rationale}</p>
              {citations.length > 0 ? (
                <div className="timeline-citations">
                  <span className="timeline-citations-label">Citations</span>
                  <div className="timeline-citation-links">
                    {citations.map((claim) => (
                      <a
                        key={`${prediction.stage}-${claim.source}-${claim.url}`}
                        href={claim.url}
                        target="_blank"
                        rel="noreferrer"
                        className="timeline-citation-link"
                      >
                        {claim.source} · {claim.field} · {claim.timestamp}
                      </a>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DrugProfilePanel(props: { selectedDrug: SearchRecord }) {
  return (
    <>
      <div className="panel-heading">
        <div>
          <p className="section-kicker">Selected profile</p>
          <h2>{props.selectedDrug.name}</h2>
        </div>
        <span className="stage-chip">{props.selectedDrug.stage}</span>
      </div>
      <div className="profile-grid">
        <InfoBlock label="Drug name" value={props.selectedDrug.name} />
        <InfoBlock label="Brand name" value={props.selectedDrug.brandName} />
        <InfoBlock label="Sponsor" value={props.selectedDrug.sponsor} />
        <InfoBlock label="Indication" value={props.selectedDrug.indication} />
        <InfoBlock label="Mechanism" value={props.selectedDrug.mechanism} />
        <InfoBlock label="Administration" value={props.selectedDrug.administration} />
        <InfoBlock label="Dosage information" value={props.selectedDrug.dosageInformation} />
        <InfoBlock label="Strength" value={props.selectedDrug.strength} />
        <InfoBlock label="Formulation type" value={props.selectedDrug.formulationType} />
        <InfoBlock label="Designations" value={props.selectedDrug.designations.join(", ") || "None"} />
      </div>
      <div className="profile-side-effects">
        <span className="profile-side-effects-label">Side effects</span>
        <div className="profile-side-effects-list">
          {props.selectedDrug.sideEffects.map((effect) => (
            <span key={effect} className="profile-side-effect-chip">{effect}</span>
          ))}
        </div>
      </div>
    </>
  );
}

function KnowledgeGraphVisualization(props: { selectedDrug: SearchRecord }) {
  const width = 860;
  const height = 520;
  const centerX = width / 2;
  const centerY = height / 2;
  const baseRadius = 190;

  const wrapLabel = (value: string, maxChars = 18) => {
    const words = value.split(" ");
    const lines: string[] = [];
    let current = "";

    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length <= maxChars) {
        current = next;
        continue;
      }

      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(word.slice(0, maxChars));
        current = word.length > maxChars ? `${word.slice(maxChars, maxChars * 2)}...` : "";
      }

      if (lines.length === 2) {
        break;
      }
    }

    if (lines.length < 2 && current) {
      lines.push(current);
    }

    if (lines.length > 2) {
      return [lines[0], `${lines[1].slice(0, Math.max(0, maxChars - 3))}...`];
    }

    return lines.slice(0, 2);
  };

  const relationshipCounts = props.selectedDrug.relationships.reduce<Record<string, number>>((counts, relationship) => {
    counts[relationship.type] = (counts[relationship.type] ?? 0) + 1;
    return counts;
  }, {});

  const coreLabel = wrapLabel(props.selectedDrug.name, 20);

  const relatedNodes = props.selectedDrug.relationships.map((relationship, index) => {
    const angle = (Math.PI * 2 * index) / Math.max(props.selectedDrug.relationships.length, 1) - Math.PI / 2;
    const radiusOffset = index % 2 === 0 ? 0 : 28;
    const orbitRadius = baseRadius + radiusOffset;
    const x = centerX + Math.cos(angle) * orbitRadius;
    const y = centerY + Math.sin(angle) * (orbitRadius * 0.72);
    const side = x >= centerX ? "right" : "left";
    const labelWidth = 168;
    const labelHeight = 74;
    const labelAnchorX = x + (side === "right" ? 54 : -54);
    const labelX = side === "right" ? labelAnchorX : labelAnchorX - labelWidth;
    const labelY = y - labelHeight / 2;
    const lines = wrapLabel(relationship.to);

    return {
      id: `${relationship.relation}-${relationship.to}`,
      relation: relationship.relation,
      type: relationship.type,
      x,
      y,
      side,
      labelX,
      labelY,
      labelWidth,
      labelHeight,
      labelAnchorX,
      lines
    };
  });

  return (
    <div className="graph-visualization">
      <div className="graph-canvas-shell">
        <div className="graph-summary-row">
          <article className="graph-summary-card">
            <span>Connected entities</span>
            <strong>{relatedNodes.length}</strong>
          </article>
          <article className="graph-summary-card">
            <span>Therapeutic area</span>
            <strong>{props.selectedDrug.therapeuticArea}</strong>
          </article>
          <article className="graph-summary-card">
            <span>Lead indication</span>
            <strong>{props.selectedDrug.indication}</strong>
          </article>
        </div>

        <svg viewBox={`0 0 ${width} ${height}`} className="graph-canvas" role="img" aria-label={`Knowledge graph for ${props.selectedDrug.name}`}>
          <defs>
            <linearGradient id="graphLine" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgba(120, 232, 212, 0.95)" />
              <stop offset="100%" stopColor="rgba(255, 209, 102, 0.92)" />
            </linearGradient>
          </defs>

          {relatedNodes.map((node) => {
            const cardJoinX = node.side === "right" ? node.labelX : node.labelX + node.labelWidth;
            const cardJoinY = node.labelY + node.labelHeight / 2;

            return (
              <g key={node.id}>
                <path
                  d={`M ${centerX} ${centerY} Q ${(centerX + node.x) / 2} ${(centerY + node.y) / 2} ${node.x} ${node.y}`}
                  className="graph-link"
                />
                <line x1={node.x} y1={node.y} x2={cardJoinX} y2={cardJoinY} className="graph-label-link" />
                <g transform={`translate(${node.labelX}, ${node.labelY})`}>
                  <rect width={node.labelWidth} height={node.labelHeight} rx={18} className={`graph-card graph-card-${node.type}`} />
                  {node.lines.map((line, lineIndex) => (
                    <text
                      key={`${node.id}-${lineIndex}`}
                      x={16}
                      y={26 + lineIndex * 16}
                      className="graph-card-title"
                    >
                      {line}
                    </text>
                  ))}
                  <text x={16} y={58} className="graph-card-meta">
                    {node.relation}
                  </text>
                </g>
              </g>
            );
          })}

          <g transform={`translate(${centerX - 110}, ${centerY - 42})`}>
            <rect width="220" height="84" rx="28" className="graph-core-card" />
            {coreLabel.map((line, lineIndex) => (
              <text key={line} x="110" y={31 + lineIndex * 18} textAnchor="middle" className="graph-core-title">
                {line}
              </text>
            ))}
            <text x="110" y="66" textAnchor="middle" className="graph-core-meta">
              {props.selectedDrug.stage}
            </text>
          </g>
        </svg>
      </div>

      <div className="graph-legend">
        <div className="graph-legend-header">
          <strong>Relationship map</strong>
          <span>{Object.keys(relationshipCounts).length} entity types</span>
        </div>
        <div className="graph-type-row">
          {Object.entries(relationshipCounts).map(([type, count]) => (
            <span key={type} className={`graph-type-chip graph-type-chip-${type}`}>
              {type} · {count}
            </span>
          ))}
        </div>
        <div className="graph-legend-list">
          {props.selectedDrug.relationships.map((relationship) => (
            <article key={`${relationship.from}-${relationship.relation}-${relationship.to}`} className="graph-legend-item">
              <span className={`graph-legend-dot graph-legend-dot-${relationship.type}`} />
              <div>
                <strong>{relationship.to}</strong>
                <p>{relationship.relation}</p>
              </div>
              <span className="graph-legend-type">{relationship.type}</span>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}

function DrugAssistantPanel(props: {
  selectedDrug: SearchRecord;
  health: HealthState | null;
  audioError: string | null;
  isSpeaking: boolean;
  isGeneratingAudio: boolean;
  onToggleAudio: () => void;
  openAILifeStatus: OpenAILifeStatus;
  openAILifeQuestion: string;
  openAILifeMessages: OpenAILifeMessage[];
  openAILifeError: string | null;
  onOpenAILifeQuestionChange: (value: string) => void;
  onOpenAILifeAsk: (event?: FormEvent<HTMLFormElement>) => void;
  isVoiceInputActive: boolean;
  onToggleVoiceInput: () => void;
  suggestedPrompts: string[];
}) {
  return (
    <section className="panel panel-span-2">
      <div className="panel-heading">
        <div>
          <p className="section-kicker">Drug copilot</p>
          <h2>Audio summary and Ask Walter for {props.selectedDrug.name}</h2>
        </div>
      </div>
      <div className="assistant-grid">
        <div className="assistant-card assistant-audio-card">
          <strong>Generate audio summary</strong>
          <p>
            Render a spoken summary for the selected drug with Gemini audio generation using the
            server-side API key.
          </p>
          <div className="assistant-actions">
            <button type="button" className="secondary-button" onClick={props.onToggleAudio} disabled={props.isGeneratingAudio}>
              {props.isGeneratingAudio ? "Generating..." : props.isSpeaking ? "Stop audio" : "Generate audio"}
            </button>
          </div>
          {props.audioError ? <p className="assistant-error">{props.audioError}</p> : null}
        </div>

        <div className="assistant-card assistant-live-card">
          <div className="assistant-live-header">
            <strong>Ask Walter</strong>
            <span className={`assistant-status assistant-status-${props.openAILifeStatus}`}>{openAILifeStatusCopy[props.openAILifeStatus]}</span>
          </div>
          <p>
            {props.health?.geminiConfigured
              ? `Ask Walter about ${props.selectedDrug.name} by typing or speaking. Walter keeps the selected drug context loaded for every reply and plays audio responses out loud.`
              : "Add GEMINI_API_KEY to the server .env file to enable Walter questions."}
          </p>
          <div className="assistant-prompts">
            {props.suggestedPrompts.map((prompt) => (
              <button key={prompt} type="button" className="query-pill query-pill-button" onClick={() => props.onOpenAILifeQuestionChange(prompt)}>
                {prompt}
              </button>
            ))}
          </div>
          <form className="assistant-form" onSubmit={props.onOpenAILifeAsk}>
            <div className="assistant-composer">
              <input
                value={props.openAILifeQuestion}
                onChange={(event) => props.onOpenAILifeQuestionChange(event.target.value)}
                placeholder={`Ask Walter about ${props.selectedDrug.name}`}
              />
              <button type="submit" className="primary-button" disabled={!props.health?.geminiConfigured || props.openAILifeStatus === "connecting" || props.openAILifeStatus === "responding"}>
                {props.openAILifeStatus === "responding" ? "Thinking..." : "Ask Walter 💬"}
              </button>
              <button type="button" className="secondary-button" disabled={!props.health?.geminiConfigured || props.openAILifeStatus === "connecting"} onClick={props.onToggleVoiceInput}>
                {props.isVoiceInputActive ? "Stop mic" : "Start voice"}
              </button>
            </div>
          </form>
          <p className="assistant-note">
            {props.isVoiceInputActive
              ? "Voice mode is live. Ask your question aloud and Walter will answer back with audio."
              : "Voice mode uses your microphone for spoken questions and Walter answers out loud."}
          </p>
          {props.openAILifeError ? <p className="assistant-error">{props.openAILifeError}</p> : null}
          <div className="assistant-chat">
            {props.openAILifeMessages.length === 0 ? (
              <p className="empty-state">No Walter messages yet. Type a question or start voice mode to begin.</p>
            ) : (
              props.openAILifeMessages.map((message, index) => (
                <article key={`${message.role}-${index}`} className={`assistant-bubble assistant-bubble-${message.role}`}>
                  <strong>{message.role === "user" ? "You" : "Walter"}</strong>
                  <p>{message.text}</p>
                </article>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function DrugGrid(props: { records: SearchRecord[]; selectedSlug: string; onSelect: (slug: string) => void }) {
  if (props.records.length === 0) {
    return <p className="empty-state">No drugs match the current search and horizon filters yet.</p>;
  }

  return (
    <div className="program-grid">
      {props.records.map((record) => {
        const stageScore = buildPredictionTimeline(record).find((item) => item.stage === record.stage);
        return (
          <button
            key={record.slug}
            type="button"
            className={`program-card ${record.slug === props.selectedSlug ? "program-card-active" : ""}`}
            onClick={() => props.onSelect(record.slug)}
          >
            <div className="program-topline">
              <span className="program-id">{record.slug}</span>
              <span className="stage-chip">{record.stage}</span>
            </div>
            <h3>{record.name}</h3>
            <p>{record.indication}</p>
            <div className="program-meta">
              <span>{record.modality}</span>
              <span>{record.therapeuticArea}</span>
            </div>
            <div className="program-score">
              <span>Current stage outlook</span>
              <strong>{formatPredictionValue(stageScore)}</strong>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function StatCard(props: { label: string; value: string; detail: string }) {
  return (
    <article className="stat-card">
      <p>{props.label}</p>
      <strong>{props.value}</strong>
      <span>{props.detail}</span>
    </article>
  );
}

function InfoBlock(props: { label: string; value: string }) {
  return (
    <div className="info-block">
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  );
}

function Metric(props: { label: string; value: number; suffix: string }) {
  return (
    <div className="metric-card">
      <span>{props.label}</span>
      <strong>
        {props.value}
        {props.suffix}
      </strong>
    </div>
  );
}

export default App;
