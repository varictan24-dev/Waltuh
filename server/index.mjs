import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConvexHttpClient } from "convex/browser";
import { BrowserProfile, RunStatus, TinyFish } from "@tiny-fish/sdk";
import { api } from "../convex/_generated/api.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(projectRoot, ".env.local") });
dotenv.config({ path: path.join(projectRoot, ".env") });

const distDir = path.join(projectRoot, "dist");
const port = Number(process.env.PORT ?? 8787);

const commonDrugQueries = ["pembrolizumab", "semaglutide", "metformin"];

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
        sponsor: "string or null",
        indication: "string or null",
        mechanism: "string or null",
        modality: "string or null",
        therapeuticArea: "string or null",
        stage: "Phase 1 | Phase 2 | Phase 3 | Approval | Launch | Unknown",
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

function mergeProgramParts(query, parts) {
  const names = parts.map((part) => coerceString(part?.name)).filter(Boolean);
  const sponsor = chooseValue(parts.map((part) => coerceString(part?.sponsor)));
  const indication = chooseValue(parts.map((part) => coerceString(part?.indication)), query);
  const mechanism = chooseValue(parts.map((part) => coerceString(part?.mechanism)));
  const modality = chooseValue(parts.map((part) => coerceString(part?.modality)));
  const therapeuticArea = chooseValue(parts.map((part) => coerceString(part?.therapeuticArea)));
  const stage = normalizeStage(chooseValue(parts.map((part) => coerceString(part?.stage)), "Unknown"));
  const designations = [...new Set(parts.flatMap((part) => toArray(part?.designations).filter(Boolean)))];
  const biomarker = parts.some((part) => part?.biomarker === true);

  return {
    name: names[0] || query,
    sponsor,
    indication,
    mechanism,
    modality: modality || inferModality(mechanism, query),
    therapeuticArea: therapeuticArea || inferTherapeuticArea(indication, mechanism),
    stage,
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

  return {
    slug: slugify(mergedProgram.name || query) || slugify(query) || "drug",
    name: mergedProgram.name,
    sponsor: mergedProgram.sponsor || "Unknown sponsor",
    indication: mergedProgram.indication || query,
    mechanism: mergedProgram.mechanism || "Mechanism not yet resolved from live sources",
    modality: mergedProgram.modality,
    therapeuticArea: mergedProgram.therapeuticArea,
    stage: mergedProgram.stage === "Unknown" ? "Phase 1" : mergedProgram.stage,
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
  };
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
      error: run.error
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
    cliInstalled: true,
    commonDrugQueries,
    sources: sourceConfigs.map((source) => ({
      id: source.id,
      label: source.label,
      url: buildSourceUrl(source.id, source.label)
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
