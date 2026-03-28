import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConvexHttpClient } from "convex/browser";
import { BrowserProfile, RunStatus, TinyFish } from "@tiny-fish/sdk";
import { GoogleGenAI } from "@google/genai";
import { api } from "../convex/_generated/api.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(projectRoot, ".env.local") });
dotenv.config({ path: path.join(projectRoot, ".env") });

const distDir = path.join(projectRoot, "dist");
const port = Number(process.env.PORT ?? 8787);

const commonDrugQueries = ["pembrolizumab", "semaglutide", "metformin"];
const defaultGeminiLiveModel = "gemini-2.5-flash-native-audio-preview-09-2025";
const deprecatedGeminiLiveModel = "gemini-live-2.5-flash-preview";
const geminiLiveModel = (process.env.GEMINI_LIVE_MODEL ?? defaultGeminiLiveModel) === deprecatedGeminiLiveModel
  ? defaultGeminiLiveModel
  : process.env.GEMINI_LIVE_MODEL ?? defaultGeminiLiveModel;
const geminiTtsModel = process.env.GEMINI_TTS_MODEL ?? "gemini-2.5-flash-preview-tts";
const geminiVoice = process.env.GEMINI_VOICE ?? "Kore";

const sourceConfigs = [
  {
    id: "clinicaltrials",
    label: "ClinicalTrials.gov",
    sourceType: "Registry"
  },
  {
    id: "pubmed",
    label: "PubMed",
    sourceType: "Publication"
  },
  {
    id: "fda",
    label: "FDA",
    sourceType: "Regulator"
  }
];

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

function getTinyFishClient() {
  const apiKey = process.env.TINYFISH_API_KEY;
  return apiKey ? new TinyFish({ apiKey }) : null;
}

function getConvexClient() {
  const url = process.env.CONVEX_URL ?? process.env.VITE_CONVEX_URL;
  return url ? new ConvexHttpClient(url) : null;
}

function getGeminiClient(apiVersion = "v1alpha") {
  const apiKey = process.env.GEMINI_API_KEY;
  return apiKey ? new GoogleGenAI({ apiKey, httpOptions: { apiVersion } }) : null;
}

function pcmToWav(base64Audio, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const pcmBuffer = Buffer.from(base64Audio, "base64");
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const wavBuffer = Buffer.alloc(44 + pcmBuffer.length);

  wavBuffer.write("RIFF", 0);
  wavBuffer.writeUInt32LE(36 + pcmBuffer.length, 4);
  wavBuffer.write("WAVE", 8);
  wavBuffer.write("fmt ", 12);
  wavBuffer.writeUInt32LE(16, 16);
  wavBuffer.writeUInt16LE(1, 20);
  wavBuffer.writeUInt16LE(channels, 22);
  wavBuffer.writeUInt32LE(sampleRate, 24);
  wavBuffer.writeUInt32LE(byteRate, 28);
  wavBuffer.writeUInt16LE(blockAlign, 32);
  wavBuffer.writeUInt16LE(bitsPerSample, 34);
  wavBuffer.write("data", 36);
  wavBuffer.writeUInt32LE(pcmBuffer.length, 40);
  pcmBuffer.copy(wavBuffer, 44);

  return wavBuffer;
}

function slugify(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function coerceString(value, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function coerceNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function normalizeStage(value) {
  const normalized = coerceString(value, "Unknown").toLowerCase();
  if (normalized.includes("phase 3")) return "Phase 3";
  if (normalized.includes("phase 2")) return "Phase 2";
  if (normalized.includes("phase 1")) return "Phase 1";
  if (normalized.includes("approv")) return "Approval";
  if (normalized.includes("launch") || normalized.includes("market")) return "Launch";
  return "Unknown";
}

function inferTherapeuticArea(indication, mechanism) {
  const haystack = `${indication} ${mechanism}`.toLowerCase();
  if (haystack.match(/melanoma|tumou?r|oncology|cancer/)) return "Oncology";
  if (haystack.match(/heart|cardio|hfpef|metabolic/)) return "Cardiometabolic";
  if (haystack.match(/alzheimer|neuro|brain|cns|parkinson/)) return "Neurology";
  if (haystack.match(/immune|arthritis|inflammation|ibd/)) return "Immunology";
  if (haystack.match(/virus|infect|antiviral|vaccine/)) return "Infectious Disease";
  return "General Medicine";
}

function inferModality(mechanism, query) {
  const haystack = `${mechanism} ${query}`.toLowerCase();
  if (haystack.includes("mrna")) return "mRNA";
  if (haystack.includes("antibody") || haystack.includes("monoclonal")) return "biologic";
  if (haystack.includes("gene")) return "gene therapy";
  if (haystack.includes("vaccine")) return "vaccine";
  if (haystack.includes("cell")) return "cell therapy";
  return "small molecule";
}

function inferSafetySignal(claims) {
  const safetyClaims = claims.filter((claim) => claim.field === "safety");
  const conflictingSafety = safetyClaims.filter((claim) => claim.stance === "conflicting");
  if (conflictingSafety.some((claim) => claim.evidenceLevel >= 4)) return "high";
  if (conflictingSafety.length > 0) return "moderate";
  return "low";
}

function buildSourceUrl(sourceId, query) {
  const encoded = encodeURIComponent(query);
  if (sourceId === "clinicaltrials") return `https://clinicaltrials.gov/search?term=${encoded}`;
  if (sourceId === "pubmed") return `https://pubmed.ncbi.nlm.nih.gov/?term=${encoded}`;
  if (sourceId === "fda") return `https://www.fda.gov/search?s=${encoded}`;
  return `https://www.google.com/search?q=${encoded}`;
}

function buildGoal(query, sourceLabel) {
  return [
    `You are collecting pharmaceutical diligence for \"${query}\" from ${sourceLabel}.`,
    "Find the most relevant current evidence for the specific drug, program, target, or indication requested.",
    "Return only strict JSON with no markdown or prose outside the JSON object.",
    "Schema:",
    JSON.stringify({
      program: {
        name: "string",
        brandName: "string or null",
        sponsor: "string or null",
        indication: "string or null",
        mechanism: "string or null",
        modality: "string or null",
        therapeuticArea: "string or null",
        stage: "Phase 1 | Phase 2 | Phase 3 | Approval | Launch | Unknown",
        administration: "string or null",
        dosageInformation: "string or null",
        strength: "string or null",
        formulationType: "string or null",
        sideEffects: ["string"],
        designations: ["string"],
        biomarker: true,
        safetySignal: "low | moderate | high | null",
        noveltyScore: 72,
        sampleSize: 120,
        endpointStrength: 0.66,
        priorSignal: 0.62
      },
      claims: [
        {
          source: sourceLabel,
          url: "https://example.com",
          timestamp: "2026-03-28",
          claim: "Grounded factual statement from the page",
          field: "efficacy | safety | regulatory | biomarker",
          stance: "supporting | conflicting | neutral",
          evidenceLevel: 4
        }
      ],
      relationships: [
        {
          from: "Drug name",
          relation: "treats",
          to: "Disease name",
          type: "drug | target | indication | effect | trial"
        }
      ],
      summary: "One sentence summary"
    }),
    "Rules:",
    "- Use site-grounded facts only from this source.",
    "- Include up to 4 claims and up to 4 relationships.",
    "- If the exact drug is unclear, choose the closest relevant pharmaceutical program and say so in summary.",
    "- Use null for unknown scalar fields and [] for unknown arrays."
  ].join("\n");
}

const knownProfiles = [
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

function normalizeProfileText(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function isMissingProfileValue(value) {
  const normalized = normalizeProfileText(value);
  return !normalized || missingProfilePattern.test(normalized);
}

function areMissingSideEffects(values) {
  return !Array.isArray(values) || values.length === 0 || values.every((value) => isMissingProfileValue(value));
}

function findKnownProfile(record) {
  const haystack = normalizeProfileText(
    [
      record.query,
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

function applyKnownProfile(record) {
  const enrichment = findKnownProfile(record);
  if (!enrichment) return record;

  return {
    ...record,
    brandName: isMissingProfileValue(record.brandName) ? enrichment.brandName : record.brandName,
    administration: isMissingProfileValue(record.administration) ? enrichment.administration : record.administration,
    dosageInformation: isMissingProfileValue(record.dosageInformation) ? enrichment.dosageInformation : record.dosageInformation,
    strength: isMissingProfileValue(record.strength) ? enrichment.strength : record.strength,
    formulationType: isMissingProfileValue(record.formulationType) ? enrichment.formulationType : record.formulationType,
    sideEffects: areMissingSideEffects(record.sideEffects) ? enrichment.sideEffects : record.sideEffects
  };
}

function normalizeClaim(claim, fallbackSourceType) {
  const field = coerceString(claim?.field, "regulatory");
  const stance = coerceString(claim?.stance, "neutral");

  return {
    source: coerceString(claim?.source, "TinyFish live source"),
    sourceType: fallbackSourceType,
    url: coerceString(claim?.url, ""),
    timestamp: coerceString(claim?.timestamp, new Date().toISOString().slice(0, 10)),
    claim: coerceString(claim?.claim, "No grounded claim returned."),
    field: ["efficacy", "safety", "regulatory", "biomarker"].includes(field) ? field : "regulatory",
    stance: ["supporting", "conflicting", "neutral"].includes(stance) ? stance : "neutral",
    evidenceLevel: clamp(coerceNumber(claim?.evidenceLevel, 3), 1, 5)
  };
}

function normalizeRelationship(relationship, programName, indication) {
  return {
    from: coerceString(relationship?.from, programName),
    relation: coerceString(relationship?.relation, "relates to"),
    to: coerceString(relationship?.to, indication || "Unknown"),
    type: ["drug", "target", "indication", "effect", "trial"].includes(relationship?.type)
      ? relationship.type
      : "target"
  };
}

function chooseValue(values, fallback = "") {
  return values.find((value) => typeof value === "string" && value.trim()) ?? fallback;
}

function getPrimaryRunCitation(result, sourceId, query) {
  const claims = toArray(result?.claims)
    .map((claim) => normalizeClaim(claim, "Database"))
    .filter((claim) => claim.url);

  if (claims.length > 0) {
    const sorted = claims.sort((left, right) => {
      const dateDiff = new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime();
      if (dateDiff !== 0) return dateDiff;
      return right.evidenceLevel - left.evidenceLevel;
    });
    const selected = sorted[0];
    return {
      citationUrl: selected.url,
      citationLabel: `${selected.source} citation`
    };
  }

  return {
    citationUrl: buildSourceUrl(sourceId, query),
    citationLabel: null
  };
}

function mergeProgramParts(query, parts) {
  const names = parts.map((part) => coerceString(part?.name)).filter(Boolean);
  const brandName = chooseValue(parts.map((part) => coerceString(part?.brandName)), names[0] || query);
  const sponsor = chooseValue(parts.map((part) => coerceString(part?.sponsor)));
  const indication = chooseValue(parts.map((part) => coerceString(part?.indication)), query);
  const mechanism = chooseValue(parts.map((part) => coerceString(part?.mechanism)));
  const modality = chooseValue(parts.map((part) => coerceString(part?.modality)));
  const therapeuticArea = chooseValue(parts.map((part) => coerceString(part?.therapeuticArea)));
  const stage = normalizeStage(chooseValue(parts.map((part) => coerceString(part?.stage)), "Unknown"));
  const administration = chooseValue(parts.map((part) => coerceString(part?.administration)), "Administration not yet resolved");
  const dosageInformation = chooseValue(parts.map((part) => coerceString(part?.dosageInformation)), "Dosage information not yet resolved");
  const strength = chooseValue(parts.map((part) => coerceString(part?.strength)), "Strength not yet resolved");
  const formulationType = chooseValue(parts.map((part) => coerceString(part?.formulationType)), "Formulation not yet resolved");
  const sideEffects = [...new Set(parts.flatMap((part) => toArray(part?.sideEffects).filter(Boolean)))];
  const designations = [...new Set(parts.flatMap((part) => toArray(part?.designations).filter(Boolean)))];
  const biomarker = parts.some((part) => part?.biomarker === true);

  return {
    name: names[0] || query,
    brandName,
    sponsor,
    indication,
    mechanism,
    modality: modality || inferModality(mechanism, query),
    therapeuticArea: therapeuticArea || inferTherapeuticArea(indication, mechanism),
    stage,
    administration,
    dosageInformation,
    strength,
    formulationType,
    sideEffects,
    designations,
    biomarker,
    noveltyScore: clamp(
      Math.round(parts.reduce((sum, part) => sum + coerceNumber(part?.noveltyScore, 70), 0) / Math.max(parts.length, 1)),
      35,
      95
    ),
    sampleSize: Math.max(...parts.map((part) => coerceNumber(part?.sampleSize, 0)), 120),
    endpointStrength: clamp(
      parts.reduce((sum, part) => sum + coerceNumber(part?.endpointStrength, 0.58), 0) / Math.max(parts.length, 1),
      0.2,
      0.95
    ),
    priorSignal: clamp(
      parts.reduce((sum, part) => sum + coerceNumber(part?.priorSignal, 0.54), 0) / Math.max(parts.length, 1),
      0.2,
      0.95
    )
  };
}

function buildLiveRecord(query, sourceResults) {
  const successful = sourceResults.filter((item) => item.status === RunStatus.COMPLETED && item.result);
  const claims = successful.flatMap((item) =>
    toArray(item.result.claims).map((claim) => normalizeClaim(claim, item.sourceType))
  );

  const mergedProgram = mergeProgramParts(
    query,
    successful.map((item) => item.result.program ?? {})
  );

  const relationships = successful
    .flatMap((item) =>
      toArray(item.result.relationships).map((relationship) =>
        normalizeRelationship(relationship, mergedProgram.name, mergedProgram.indication)
      )
    )
    .filter(
      (relationship, index, items) =>
        items.findIndex(
          (candidate) =>
            candidate.from === relationship.from &&
            candidate.relation === relationship.relation &&
            candidate.to === relationship.to
        ) === index
    );

  const supporting = claims.filter((claim) => claim.stance === "supporting").length;
  const conflicting = claims.filter((claim) => claim.stance === "conflicting").length;
  const evidenceAvg = claims.reduce((sum, claim) => sum + claim.evidenceLevel, 0) / Math.max(claims.length, 1);

  if (relationships.length === 0 && mergedProgram.indication) {
    relationships.push({
      from: mergedProgram.name,
      relation: "treats",
      to: mergedProgram.indication,
      type: "indication"
    });
  }

  return applyKnownProfile({
    query,
    slug: slugify(mergedProgram.name || query) || slugify(query) || "drug",
    name: mergedProgram.name,
    brandName: mergedProgram.brandName || mergedProgram.name,
    sponsor: mergedProgram.sponsor || "Unknown sponsor",
    indication: mergedProgram.indication || query,
    mechanism: mergedProgram.mechanism || "Mechanism not yet resolved from live sources",
    modality: mergedProgram.modality,
    therapeuticArea: mergedProgram.therapeuticArea,
    stage: mergedProgram.stage === "Unknown" ? "Phase 1" : mergedProgram.stage,
    administration: mergedProgram.administration,
    dosageInformation: mergedProgram.dosageInformation,
    strength: mergedProgram.strength,
    formulationType: mergedProgram.formulationType,
    sideEffects: mergedProgram.sideEffects.length > 0 ? mergedProgram.sideEffects : ["Side effects not yet resolved from live sources"],
    designations: mergedProgram.designations,
    biomarker: mergedProgram.biomarker || claims.some((claim) => claim.field === "biomarker"),
    safetySignal: inferSafetySignal(claims),
    noveltyScore: mergedProgram.noveltyScore,
    sponsorSuccessRate: clamp(0.42 + mergedProgram.designations.length * 0.05 + (supporting - conflicting) * 0.04, 0.2, 0.82),
    sampleSize: mergedProgram.sampleSize,
    endpointStrength: clamp(
      mergedProgram.endpointStrength + (evidenceAvg - 3) * 0.05 + supporting * 0.02 - conflicting * 0.03,
      0.2,
      0.95
    ),
    priorSignal: clamp(mergedProgram.priorSignal + supporting * 0.03 - conflicting * 0.04, 0.2, 0.95),
    relationships,
    claims
  });
}

async function persistSyncResult(query, generatedAt, record, runs) {
  const convex = getConvexClient();
  if (!convex) {
    return null;
  }

  return await convex.mutation(api.drugs.upsertFromSync, {
    query,
    generatedAt,
    record,
    runs: runs.map((run) => ({
      sourceId: run.sourceId,
      sourceLabel: run.sourceLabel,
      sourceType: run.sourceType,
      runId: run.runId,
      status: run.status,
      steps: run.steps,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      error: run.error,
      citationUrl: run.citationUrl ?? null,
      citationLabel: run.citationLabel ?? null
    }))
  });
}

async function runSource(client, query, source) {
  try {
    const response = await client.agent.run({
      url: buildSourceUrl(source.id, query),
      goal: buildGoal(query, source.label),
      browser_profile: BrowserProfile.STEALTH
    });
    const citation = getPrimaryRunCitation(response.result, source.id, query);

    return {
      sourceId: source.id,
      sourceLabel: source.label,
      sourceType: source.sourceType,
      runId: response.run_id,
      status: response.status,
      steps: response.num_of_steps ?? 0,
      startedAt: response.started_at,
      finishedAt: response.finished_at,
      error: response.error?.message ?? null,
      citationUrl: citation.citationUrl,
      citationLabel: citation.citationLabel,
      result: response.result ?? null
    };
  } catch (error) {
    return {
      sourceId: source.id,
      sourceLabel: source.label,
      sourceType: source.sourceType,
      runId: null,
      status: RunStatus.FAILED,
      steps: 0,
      startedAt: null,
      finishedAt: null,
      error: error instanceof Error ? error.message : "Unknown TinyFish error",
      citationUrl: buildSourceUrl(source.id, query),
      citationLabel: null,
      result: null
    };
  }
}

async function syncDrugQuery(query) {
  const client = getTinyFishClient();
  if (!client) {
    const error = "TinyFish is installed, but TINYFISH_API_KEY is not configured on the server.";
    return { ok: false, status: 503, error, runs: [] };
  }

  const generatedAt = new Date().toISOString();
  const runs = await Promise.all(sourceConfigs.map((source) => runSource(client, query, source)));
  const completedCount = runs.filter((run) => run.status === RunStatus.COMPLETED).length;

  if (completedCount === 0) {
    return {
      ok: false,
      status: 502,
      error: "TinyFish runs did not return completed results for any configured source.",
      runs
    };
  }

  const record = buildLiveRecord(query, runs);
  await persistSyncResult(query, generatedAt, record, runs);

  return {
    ok: true,
    status: 200,
    payload: {
      query,
      generatedAt,
      record,
      runs
    }
  };
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    tinyfishConfigured: Boolean(process.env.TINYFISH_API_KEY),
    convexConfigured: Boolean(process.env.CONVEX_URL ?? process.env.VITE_CONVEX_URL),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    geminiLiveModel,
    geminiTtsModel,
    geminiVoice,
    cliInstalled: true,
    commonDrugQueries,
    sources: sourceConfigs.map((source) => ({
      id: source.id,
      label: source.label,
      url: buildSourceUrl(source.id, commonDrugQueries[0])
    }))
  });
});

app.post("/api/live-sync", async (req, res) => {
  const query = coerceString(req.body?.query);
  if (!query) {
    res.status(400).json({ error: "A drug, program, or indication query is required." });
    return;
  }

  const result = await syncDrugQuery(query);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error, runs: result.runs });
    return;
  }

  res.json(result.payload);
});

app.post("/api/gemini-live/token", async (_req, res) => {
  const gemini = getGeminiClient("v1alpha");
  if (!gemini) {
    res.status(503).json({ error: "Walter is not configured. Set GEMINI_API_KEY in the server environment." });
    return;
  }

  try {
    const now = Date.now();
    const token = await gemini.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
        newSessionExpireTime: new Date(now + 5 * 60 * 1000).toISOString(),
        httpOptions: { apiVersion: "v1alpha" },
        liveConnectConstraints: {
          model: geminiLiveModel,
          config: {
            responseModalities: ["AUDIO"],
            temperature: 0.4,
            maxOutputTokens: 512,
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: geminiVoice
                }
              }
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            sessionResumption: {}
          }
        }
      }
    });

    if (!token?.name) {
      throw new Error("Gemini did not return an ephemeral token.");
    }

    res.json({
      token: token.name,
      model: geminiLiveModel,
      voice: geminiVoice,
      expiresAt: token.expireTime ?? new Date(now + 30 * 60 * 1000).toISOString(),
      newSessionExpiresAt: token.newSessionExpireTime ?? new Date(now + 5 * 60 * 1000).toISOString()
    });
  } catch (error) {
    res.status(502).json({
      error: error instanceof Error ? error.message : "Walter token request failed."
    });
  }
});

app.post("/api/gemini-audio-summary", async (req, res) => {
  const text = coerceString(req.body?.text);
  if (!text) {
    res.status(400).json({ error: "Summary text is required for Gemini audio generation." });
    return;
  }

  const gemini = getGeminiClient("v1beta");
  if (!gemini) {
    res.status(503).json({ error: "Gemini audio is not configured. Set GEMINI_API_KEY in the server environment." });
    return;
  }

  try {
    const response = await gemini.models.generateContent({
      model: geminiTtsModel,
      contents: [{ parts: [{ text }] }],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: geminiVoice
            }
          }
        }
      }
    });

    const audioBase64 = response.data;
    if (!audioBase64) {
      throw new Error("Gemini audio generation did not return audio data.");
    }

    const wavBuffer = pcmToWav(audioBase64);
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "no-store");
    res.send(wavBuffer);
  } catch (error) {
    res.status(502).json({
      error: error instanceof Error ? error.message : "Gemini audio generation failed."
    });
  }
});

app.post("/api/seed-common-drugs", async (_req, res) => {
  const settled = await Promise.all(commonDrugQueries.map(async (query) => {
    const result = await syncDrugQuery(query);
    return {
      query,
      ok: result.ok,
      error: result.ok ? null : result.error,
      runs: result.ok ? result.payload.runs : result.runs
    };
  }));

  res.json({
    ok: settled.some((result) => result.ok),
    seeded: settled.filter((result) => result.ok).length,
    results: settled
  });
});

app.use(express.static(distDir));
app.get(/^(?!\/api\/).*/, (req, res) => {
  res.sendFile(path.join(distDir, "index.html"), (error) => {
    if (error) {
      res.status(404).send("Build output not found. Run `npm run dev` or `npm run build` first.");
    }
  });
});

app.listen(port, () => {
  console.log(`Walter Analytics server listening on http://localhost:${port}`);
});
