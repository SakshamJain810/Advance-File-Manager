# ADR-004 — Store Design

Zustand stores hold UI/domain state only (navigation, selection, clipboard, entries). No business logic in stores; orchestration lives in controllers, business logic in services, events on a typed event bus.
