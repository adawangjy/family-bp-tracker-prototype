# family-bp-tracker-prototype
A browser-based family blood pressure tracker &amp; alert prototype built with AI-assisted rules (Chinese hypertension guidelines).

# Family Blood Pressure Tracker & Smart Alert Prototype

A lightweight, client-side web prototype designed to log daily blood pressure readings for multiple family members and trigger automated health alerts based on clinical guidelines.

## 🎯 Problem & Motivation
Managing blood pressure across different age groups in a household requires tailored thresholds rather than a one-size-fits-all alert. I built this prototype using AI-assisted development ("vibe coding") to explore how business rules from clinical guidelines can be translated into an intuitive, zero-backend user tool.

## ✨ Key Features
* **Multi-User Profiles:** Store and switch between family members with custom **name, gender, and age group** (`<18`, `18–64`, `65–79`, and `80+` years) persisted via `localStorage`.
* **Rule-Based Health Alerts:** Categorises readings into Normal, Elevated, Stage 1–3 Hypertension, and Hypotension aligned with Chinese Hypertension Guidelines, with age-specific safety prompts (e.g., relaxed thresholds and fall-prevention alerts for seniors aged 80+).
* **Trend Visualisation & CSV Export:** Displays 7-day averages, interactive trend lines with dynamic reference thresholds, and one-click CSV export for spreadsheet review.

## 🛠️ Tools & Approach
* **Tech Stack:** HTML5, CSS3, Vanilla JavaScript, Chart.js (single-file deployment, runs directly in any browser).
* **BA Focus:** Requirement decomposition, business rule mapping, user-state isolation, and rapid prototyping.
