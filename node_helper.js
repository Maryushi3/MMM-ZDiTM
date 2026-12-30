/* MMM-ZDiTM — node_helper.js
 *
 * Polls ZDiTM Szczecin's public departure-boards API (v2) for a configurable
 * list of stops, filters each stop's departures down to the requested line
 * numbers, and pushes the result to the front-end module.
 *
 * API docs: https://www.zditm.szczecin.pl/pl/zditm/dla-programistow/api-tablice-odjazdow
 * Data license: CC0 1.0 — no API key required.
 *
 * Resiliency notes (relevant if you run more than one MagicMirror instance
 * against the same stops):
 * - Each request has a timeout (config.requestTimeoutMs) so a hung request
 *   doesn't pile up across refresh cycles.
 * - A failed request is retried once after a short delay (config.retryDelayMs)
 *   before that stop is reported as errored for this cycle.
 * - The very first fetch after startup is delayed by a random amount (up to
 *   config.startupJitterMaxMs) so that multiple instances started at the same
 *   time don't poll in perfect lockstep forever. Every fetch after that stays
 *   on the exact configured interval — this only affects the initial offset,
 *   not the steady-state cadence.
 */

const NodeHelper = require("node_helper");

module.exports = NodeHelper.create({
	start() {
		this.timer = null;
		this.config = null;
		console.log("[MMM-ZDiTM] node_helper started");
	},

	socketNotificationReceived(notification, payload) {
		if (notification === "ZDITM_INIT") {
			this.config = payload;

			if (this.timer) clearInterval(this.timer);

			const jitterMax = this.config.startupJitterMaxMs ?? 5000;
			const jitter = Math.floor(Math.random() * jitterMax);

			setTimeout(() => {
				this.fetchAll();
				this.timer = setInterval(() => this.fetchAll(), this.config.updateInterval);
			}, jitter);
		}
	},

	// fetch() with a hard timeout, so a stalled connection can't hang around
	// past the next refresh cycle.
	async fetchWithTimeout(url, options, timeoutMs) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			return await fetch(url, { ...options, signal: controller.signal });
		} finally {
			clearTimeout(timer);
		}
	},

	// One retry on failure (network error, timeout, or non-2xx), with a
	// short delay in between. Distinguishes a 429 in the error message so
	// it's obvious in logs if ZDiTM's rate limit is actually the cause.
	async fetchStopData(stop) {
		const url =
			`https://www.zditm.szczecin.pl/api/v2/departure-boards/${stop.number}` +
			`?limit=${this.config.fetchLimit || 20}&format=json`;

		const options = {
			headers: {
				"User-Agent": this.config.userAgent || "MMM-ZDiTM (MagicMirror module, personal/non-commercial use)"
			}
		};

		const timeoutMs = this.config.requestTimeoutMs || 8000;
		const maxAttempts = 1 + (this.config.maxRetries ?? 1);
		let lastError = null;

		for (let attempt = 1; attempt <= maxAttempts; attempt++) {
			try {
				const res = await this.fetchWithTimeout(url, options, timeoutMs);

				if (!res.ok) {
					throw new Error(res.status === 429 ? "rate limited (HTTP 429)" : `HTTP ${res.status}`);
				}

				return await res.json();
			} catch (err) {
				lastError = err.name === "AbortError" ? new Error(`timeout after ${timeoutMs}ms`) : err;

				if (attempt < maxAttempts) {
					await new Promise((resolve) => setTimeout(resolve, this.config.retryDelayMs ?? 1500));
				}
			}
		}

		throw lastError;
	},

	async fetchAll() {
		if (!this.config || !Array.isArray(this.config.stops)) return;

		const results = {};
		const staggerMs = this.config.requestStaggerMs ?? 300;

		await Promise.all(
			this.config.stops.map(async (stop, index) => {
				if (staggerMs > 0 && index > 0) {
					await new Promise((resolve) => setTimeout(resolve, index * staggerMs));
				}

				const startedAt = Date.now();
				try {
					const json = await this.fetchStopData(stop);
					const allDepartures = (json && json.data && json.data.departures) || [];
					const perLineCap = this.config.departuresPerLine || 3;

					// Keep only the line numbers this stop config asks for,
					// drop cancelled trips, and group by line number, capping
					// each line's list independently (assumes the API returns
					// departures already sorted chronologically per stop).
					const byLine = {};
					allDepartures
						.filter((d) => stop.lines.includes(d.line.number))
						.filter((d) => !d.departure_time.canceled)
						.forEach((d) => {
							const key = d.line.number;
							if (!byLine[key]) byLine[key] = [];
							if (byLine[key].length < perLineCap) byLine[key].push(d);
						});

					results[stop.id] = {
						id: stop.id,
						name: stop.name,
						direction: stop.direction,
						linesData: byLine,
						error: null,
						updatedAt: (json && json.data && json.data.updated_at) || null
					};
				} catch (err) {
					const elapsedMs = Date.now() - startedAt;
					console.error(`[MMM-ZDiTM] fetch failed for stop ${stop.number} (${stop.name}) after ${elapsedMs}ms:`, err.message);
					results[stop.id] = {
						id: stop.id,
						name: stop.name,
						direction: stop.direction,
						linesData: {},
						error: err.message,
						updatedAt: null
					};
				}
			})
		);

		this.sendSocketNotification("ZDITM_DATA", results);
	}
});
