/**
 * A new form note: a monthly supplier data request with one of each kind of
 * question, so whoever starts one sees what's possible and deletes the rest.
 */
export function formTemplate(opts: { company?: string | null } = {}): string {
	return `---
title: Monthly supplier data request
mdpubs-form: true
mdpubs-form-email: required
mdpubs-form-one-per-email: true
mdpubs-form-submit: Send my answers
mdpubs-form-thanks: Thank you. Your numbers are in.
${opts.company ? `mdpubs-company: ${opts.company}\n` : ''}---

We collect a few numbers from each supplier every month. It takes about 5 minutes, and you can change your answers later from the link you get at the end.

## What's your company called? {#company}
type: text
required: true
placeholder: Acme Sdn Bhd

## Which sites does this cover? {#sites}
type: choice
multiple: true
other: true

- Kuala Lumpur
- Penang
- Johor Bahru

## Do you meter your energy use? {#metered}
type: yesno
required: true

## Energy use this month {#energy}
type: grid
show-if: metered = yes
rows: Electricity, Diesel, Natural gas
columns:
- Amount: number
- Unit: select(kWh, MWh, L, m3)
import: true

Use your meter readings. You can fill this from your own Excel or CSV file.

## Staff on site at month end {#staff}
type: number
unit: people
min: 0

## How easy was this form to fill in? {#ease}
type: rating
max: 5

## Anything we should know? {#notes}
type: long
placeholder: Changes in operations, estimates, missing data…

## Supporting documents {#docs}
type: file
accept: .pdf, .xlsx, .csv
max-files: 3
`;
}
