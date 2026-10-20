# Spec 22: Operator Controls & Herd Map UX

## 1. Module Overview & Purpose
Turns the ranch common operating picture into a customer-operable console. Operators switch industry profiles, see herds as moving clusters, latch gates, sound a camera siren, and hide retired cameras without editing `.env` or restarting the server.

This spec is the frontend half of the productionization audit. Backend contracts live in `specs/21-production-persistence-and-apis.md`. Herd geometry lives in `specs/20-bovine-physics-herd-clustering.md`.

---

## 2. Dependencies & Target Paths
- **Depends on:** Specs 13, 16, 17, 20, 21.
- **HTML source of truth:** `public/index.html`. `src/web/app.py` must serve that file from disk for `/` and `/cop`, and keep the embedded HTML string only as a fallback if the file is missing. After UI edits, copy the same markup into `index.html` so the static CDN copy stays aligned.
- **APIs consumed:**
  - `GET` / `POST /api/v1/domain-profile`
  - `GET /api/v1/cop/state` fields `herd_clusters`, track `behavior_state`, track `is_straggler`
  - `POST /api/v1/chokepoints`
  - `PATCH /api/v1/chokepoints/{id}/latch`
  - `POST /api/v1/cameras/{id}/deterrent`
  - `GET /api/v1/cameras` for the simulation camera dropdown
  - Existing `DELETE /api/v1/zones/{id}` and `DELETE /api/v1/admin/users/{id}`

---

## 3. Operator Controls

### 3.1 Live industry profile switcher
Add a header dropdown with three options:
- `ranch_livestock` — Ranch & Livestock
- `industrial_terminal` — Container Terminal
- `critical_infrastructure` — Solar Infrastructure

On change, `POST /api/v1/domain-profile` with `{"profile_type": "..."}`, then reload labels, zone overlays, and the copilot persona from the next SSE or state payload. The control must work without a process restart.

### 3.2 Herd hulls and behavior badges
When `state.herd_clusters` is present, draw each cluster as a translucent polygon on the map. Each hull label shows headcount and the dominant state: `GRAZING`, `RESTING`, `TRANSIT`, or `STAMPEDE_FLIGHT`. Tracks with `is_straggler=true` get a visible straggler marker distinct from the herd hull.

### 3.3 Gate and water-trough latch
Chokepoint markers are clickable. The inspector shows `Latched` when `is_accessible_to_response` is true and `Open / Unlatched` when it is false, and a toggle calls `PATCH /api/v1/chokepoints/{id}/latch`. A map action creates a gate, cattle guard, or water trough through `POST /api/v1/chokepoints` at the clicked longitude and latitude.

### 3.4 Camera inspector and fleet filter
- `#camera-modal` **Trigger Siren** calls `POST /api/v1/cameras/{id}/deterrent`. It must not use `alert()` as the implementation.
- Past events in that drawer show snapshot thumbnails. A thumbnail click opens the existing vision analysis view.
- The left fleet header has an **Active Only** toggle that hides cameras whose status is `offline`.
- `#sel-camera` in the simulation bar is filled from `GET /api/v1/cameras`, not a hardcoded name list.
- Zone and user admin tables expose delete actions bound to the existing DELETE routes.

---

## 4. Acceptance Criteria
- [ ] Changing the header profile updates `GET /api/v1/domain-profile` without a restart.
- [ ] A two-animal herd renders one hull; an isolated animal renders as a straggler.
- [ ] Gate toggle and siren buttons hit the Spec 21 endpoints and update the drawer from the response.
- [ ] Active Only hides offline cameras and shows them again when cleared.
- [ ] `/cop` HTML is read from `public/index.html` when that file exists.
- [ ] Selenium covers the profile switcher, siren, gate latch, herd hull, and active filter at desktop and a narrow viewport.
