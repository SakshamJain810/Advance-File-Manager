# ADR-002 — Explorer Engine

The Explorer is the core engine of AFM-X. All file operations flow through a single Explorer domain: Store -> Controller -> Service -> Bridge. UI components are presentation-only.
