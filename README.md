# Walter Analytics

Walter Analytics is an autonomous pharmaceutical intelligence workspace that extracts, structures, and analyzes drug-development evidence from the live web.

It combines:

- a React dashboard for evidence review, contradiction detection, and explainable trial forecasting
- a Node/Express backend for live sync workflows
- TinyFish-powered autonomous web extraction across live pharmaceutical sources
- source-grounded program profiles, relationships, and stage-wise probability estimates

## One-Line Pitch

An autonomous web agent that transforms fragmented pharmaceutical data into a live knowledge graph and predicts drug trial success with explainable AI.

## Overview

Walter Analytics is designed to continuously extract, structure, and analyze pharmaceutical data from the open web in order to:

- build a dynamic pharmaceutical knowledge graph
- detect and reconcile conflicting medical evidence
- predict the probability of drug success across clinical trial phases
- provide explainable, real-time insights for decision-making

The system leverages TinyFish AI for resilient web scraping and navigation across complex, anti-bot, and dynamic web environments.

## Problem Statement

Pharmaceutical data is:

- fragmented across multiple sources such as journals, registries, and regulatory sites
- inconsistent in format across PDFs, HTML pages, APIs, and JavaScript-rendered sites
- often contradictory
- difficult to synthesize into actionable intelligence

Drug development also has extremely high failure rates, and teams often lack tools that can combine live evidence with transparent trial-success forecasting.

## Goals And Objectives

### Primary Goals

- automate extraction of pharmaceutical data from the live web
- build a continuously updating knowledge graph
- provide stage-wise success probability predictions
- handle contradictory data transparently

### Secondary Goals

- enable complex querying such as similar-drug discovery and comparative success analysis
- provide explainable AI outputs
- reduce manual literature review time

## Target Users

- pharmaceutical researchers
- biotech investors and analysts
- healthcare professionals
- regulatory strategists
- students and pharmacology learners

## Key Features

### 1. Autonomous Web Data Extraction

TinyFish-powered extraction is intended to:

- navigate dynamic and anti-bot sites
- extract data from clinical trial registries, scientific publications, regulatory announcements, drug databases, and healthcare platforms
- handle PDFs, JavaScript-rendered pages, pagination, and hidden content

### 2. Pharmaceutical Knowledge Graph

Core entity types:

- drugs
- targets
- indications
- adverse effects
- interactions
- trial outcomes
- regulatory status

Example relationships:

- drug -> treats -> disease
- drug -> inhibits -> receptor
- drug -> causes -> adverse effect
- trial -> evaluates -> drug

### 3. Contradiction Detection Engine

The contradiction layer identifies conflicting claims across sources and tags each claim with:

- source
- evidence level
- timestamp

The UI is designed to display:

- consensus versus disagreement
- confidence scores

### 4. Trial Success Prediction Engine

Walter Analytics estimates probability of:

- Phase 1 success
- Phase 2 success
- Phase 3 success
- FDA approval
- market launch

Example model inputs:

- therapeutic area
- mechanism novelty
- prior trial results
- sample size
- endpoints
- safety signals
- biomarker presence
- sponsor history
- regulatory designations

Example outputs:

- probabilities in percent
- confidence intervals
- explanation of key drivers

### 5. Explainability Layer

The explainability layer answers "Why this prediction?" by highlighting:

- supporting evidence
- conflicting evidence
- risk factors
- traceable source links

### 6. Real-Time Updates

The intended live system updates graph state and predictions when:

- new trial results appear
- new publications are released
- regulatory changes occur

## System Architecture

```text
                ┌──────────────────────┐
                │   Web Sources        │
                │ (PubMed, trials, etc)│
                └─────────┬────────────┘
                          ↓
                ┌──────────────────────┐
                │ TinyFish AI Agent    │
                │ (scraping/navigation)│
                └─────────┬────────────┘
                          ↓
                ┌──────────────────────┐
                │ Data Extraction LLM  │
                │ (structure parsing)  │
                └─────────┬────────────┘
                          ↓
                ┌──────────────────────┐
                │ Knowledge Graph DB   │
                └─────────┬────────────┘
                          ↓
        ┌──────────────────────────────────┐
        │ Prediction + Conflict Engine     │
        └─────────┬────────────────────────┘
                  ↓
        ┌──────────────────────────────────┐
        │ User Interface / Query Layer     │
        └──────────────────────────────────┘
```

## Data Sources

Example source targets include:

- PubMed
- PubChem
- UpToDate
- ClinicalTrials.gov
- U.S. Food and Drug Administration
- HealthHub

The current live integration in this repo is wired to:

- ClinicalTrials.gov
- PubMed
- FDA

## MVP Scope

### Must-Have

- TinyFish scraping for 2 to 3 sources
- basic knowledge graph centered on drug, trial, and outcome
- simple success model
- UI showing:
  - drug profile
  - trial stages
  - probability estimates

### Nice-To-Have

- contradiction detection
- explainability panel
- real-time updates

## Evaluation Metrics

### Technical

- extraction accuracy
- scraping success rate
- data retrieval latency

### Model

- prediction accuracy versus historical outcomes
- calibration between predicted and realized success

### Product

- time saved versus manual research
- user trust in outputs

## Risks And Challenges

| Risk | Mitigation |
| --- | --- |
| Anti-bot protections | TinyFish adaptive browsing |
| Inconsistent data formats | LLM-based parsing |
| Contradictory sources | Confidence plus evidence layering |
| Limited training data | Bootstrap from historical datasets |
| Hallucination risk | Strict source grounding |

## Future Enhancements

- portfolio-level biotech risk scoring
- automated alerts for trial success or failure updates
- integration with financial data
- simulation of trial design changes
- recommendation engine for better trial strategies

## Current Implementation

This repository currently includes:

- a live sync form in the frontend dashboard
- a TinyFish-backed Node API server
- source normalization into a common drug record shape
- contradiction detection and explainable scoring in the UI
- fallback seeded pharmaceutical sample data

## Run It

```bash
cp .env.example .env
# add your TINYFISH_API_KEY to .env
npm install
npm run dev
```

The frontend runs on `http://localhost:3000` and the API server runs on `http://localhost:8787`.

## TinyFish Setup

Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys), then place it in `.env`:

```bash
TINYFISH_API_KEY=your_key_here
```

Without that key, the dashboard still loads, but live sync requests return a configuration error instead of launching real extraction runs.

## Project Structure

- `src/App.tsx`: dashboard UI, live sync form, and drug intelligence views
- `server/index.mjs`: TinyFish-backed ingestion API and record normalization
- `src/data/mockData.ts`: seeded fallback dataset
- `src/lib/scoring.ts`: explainable stage prediction logic
- `src/lib/contradictions.ts`: evidence conflict detection

## Verification

Verified locally:

- `npm run build`
- `GET /api/health`
- `POST /api/live-sync` returns a clean missing-key error until `TINYFISH_API_KEY` is configured
