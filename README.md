# Walter Analytics

Walter Analytics is a Node-based MVP for an autonomous pharmaceutical intelligence workspace. It demonstrates:

- a portfolio view of drug programs
- a lightweight knowledge graph for entity relationships
- contradiction detection across evidence sources
- explainable phase-by-phase success scoring

## Toolchain

The project was developed with a local Node runtime in this workspace, but the repository itself is standard Node/Vite and can be run in any normal Node environment.

```bash
npm install
npm run dev
npm run build
```

## Project structure

- `src/App.tsx`: dashboard UI and feature composition
- `src/data/mockData.ts`: source-grounded pharmaceutical sample dataset
- `src/lib/scoring.ts`: explainable stage prediction logic
- `src/lib/contradictions.ts`: evidence conflict detection

## Next steps

- replace mock data with Tinyfish ingestion adapters
- persist entities and edges into a graph database
- swap the heuristic scorer for a trained model backed by historical outcomes
- add source freshness jobs and alerting
