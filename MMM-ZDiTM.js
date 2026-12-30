/* MMM-ZDiTM — MMM-ZDiTM.js
 *
 * Displays live departures from ZDiTM Szczecin (public API v2), grouped by
 * physical stop/platform. Each configured "stop" entry can list several
 * line numbers, so two lines sharing the same platform are shown together
 * from a single API call.
 */

Module.register("MMM-ZDiTM", {

	defaults: {
		updateInterval: 20 * 1000,   // how often to re-fetch, ms (API itself refreshes ~every 10s)
		fetchLimit: 20,               // how many upcoming departures to request per stop before filtering
		departuresPerLine: 3,         // how many upcoming times to keep per line (used by both modes)
		absoluteTimeThresholdMinutes: 15, // compact mode: departures at/after this many minutes show clock time (e.g. "14:30") instead of relative minutes; set to null to always show relative minutes
		showClockInCompact: true,     // compact mode: also show a small clock time next to the relative minutes (e.g. "12′ (14:30)"), like detailed mode already does. Only affects departures still shown as relative minutes — departures already past absoluteTimeThresholdMinutes just show the clock time once, not twice.
		displayMode: "compact",       // "compact" (relative/mixed chips), "absolute" (clock-time-only chips), "detailed" (one row per departure), "board" (one row per line: next departure big, the one after it small), or "columns" (like compact, but the minutes and the later clock times stand in columns and the direction is only named in the stop heading)
		detailedMaxRows: 6,           // detailed mode only: total departure rows shown per stop, across all its lines
		animationSpeed: 0,            // ms for MagicMirror's built-in fade transition on each refresh; 0 = instant swap, no fade (recommended, since this module refreshes often)
		showHeader: true,
		header: "Odjazdy ZDiTM",
		userAgent: "MMM-ZDiTM (MagicMirror module, personal/non-commercial use)",

		// --- network resiliency (used by node_helper.js) ---
		requestTimeoutMs: 12000,      // abort a single API request if it hangs longer than this
		maxRetries: 1,                // retry a failed request this many times (in addition to the first attempt) before marking that stop errored for the cycle
		retryDelayMs: 1500,           // wait this long between a failed attempt and its retry
		startupJitterMaxMs: 5000,     // delay the very first fetch by a random amount (0 to this many ms) after MagicMirror starts, so multiple mirror instances polling the same stops don't request in lockstep. Only affects the initial offset — every fetch after that stays exactly updateInterval apart.
		requestStaggerMs: 300,        // delay between issuing each stop's request within a single refresh cycle, so 3 stops don't open 3 simultaneous connections at once (helps on constrained networks/hardware)

		// Each entry = one physical stop/platform. `lines` filters which
		// line numbers to keep from that platform's departure board.
		stops: []
	},

	getStyles() {
		return ["MMM-ZDiTM.css"];
	},

	start() {
		this.data_by_stop = {};
		this.loaded = false;
		this.sendSocketNotification("ZDITM_INIT", this.config);
	},

	socketNotificationReceived(notification, payload) {
		if (notification === "ZDITM_DATA") {
			this.data_by_stop = payload;
			this.loaded = true;
			this.updateDom(this.config.animationSpeed);
		}
	},

	// minutes between "now" and a given ISO timestamp
	minutesUntil(isoString) {
		const diffMs = new Date(isoString).getTime() - Date.now();
		return Math.max(0, Math.round(diffMs / 60000));
	},

	// minutes of delay = estimated - scheduled
	delayMinutes(dep) {
		const sched = new Date(dep.departure_time.scheduled).getTime();
		const est = new Date(dep.departure_time.estimated).getTime();
		return Math.round((est - sched) / 60000);
	},

	formatClock(isoString) {
		const d = new Date(isoString);
		const hh = String(d.getHours()).padStart(2, "0");
		const mm = String(d.getMinutes()).padStart(2, "0");
		return `${hh}:${mm}`;
	},

	// Compact-mode single time chip: minutes when the departure is soon,
	// switching to a clock time once it's far enough out that the exact
	// time is more useful than a countdown (threshold configurable).
	formatCompactTime(dep) {
		if (dep.departure_time.departing_now) {
			return `<span class="zditm-now">&gt;&gt;&gt;</span>`;
		}
		const minutes = this.minutesUntil(dep.departure_time.estimated);
		let cls = "zditm-chip-sched"; // no live data yet, scheduled only

		if (dep.departure_time.real_time) {
			const delay = this.delayMinutes(dep);
			cls = delay >= 2 ? "zditm-chip-late" : (delay <= -2 ? "zditm-chip-early" : "zditm-chip-live");
		}

		const threshold = this.config.absoluteTimeThresholdMinutes;
		const pastThreshold = threshold !== null && minutes >= threshold;

		if (pastThreshold) {
			let delayHtml = "";
			if (dep.departure_time.real_time) {
				const delay = this.delayMinutes(dep);
				if (delay >= 2) {
					delayHtml = ` <span class="zditm-delay zditm-late xsmall">+${delay}&#8242;</span>`;
				} else if (delay <= -2) {
					delayHtml = ` <span class="zditm-delay zditm-early xsmall">${delay}&#8242;</span>`;
				}
			}
			return `<span class="${cls}">${this.formatClock(dep.departure_time.estimated)}</span>${delayHtml}`;
		}

		let label = `<span class="${cls}">${minutes}&#8242;</span>`;
		if (this.config.showClockInCompact) {
			label += ` <span class="zditm-chip-clock dimmed xsmall">(${this.formatClock(dep.departure_time.estimated)})</span>`;
		}
		return label;
	},

	// Absolute-mode chip: always a clock time, no relative countdown and
	// no ">>>" for departing-now — just the time, colored by status.
	formatAbsoluteTime(dep) {
		let cls = "zditm-chip-sched";
		if (dep.departure_time.real_time) {
			const delay = this.delayMinutes(dep);
			cls = delay >= 2 ? "zditm-chip-late" : (delay <= -2 ? "zditm-chip-early" : "zditm-chip-live");
		}
		return `<span class="${cls}">${this.formatClock(dep.departure_time.estimated)}</span>`;
	},

	getDom() {
		const wrapper = document.createElement("div");
		wrapper.className = "mmm-zditm";

		if (!this.loaded) {
			wrapper.className += " dimmed light small";
			wrapper.innerHTML = "Ładowanie rozkładów…";
			return wrapper;
		}

		if (this.config.displayMode === "board") {
			wrapper.appendChild(this.buildBoard());
			return wrapper;
		}

		this.config.stops.forEach((stopCfg) => {
			const stopData = this.data_by_stop[stopCfg.id];
			wrapper.appendChild(this.buildStopBlock(stopCfg, stopData));
		});

		return wrapper;
	},

	// "board" mode: no stop headings, one row per line and stop.
	buildBoard() {
		const board = document.createElement("div");
		board.className = "zditm-board";
		const span = (row, cls, text) => {
			const el = document.createElement("span");
			el.className = cls;
			el.textContent = text;
			row.appendChild(el);
			return el;
		};

		this.config.stops.forEach((stopCfg) => {
			const stopData = this.data_by_stop[stopCfg.id];
			const failed = !stopData || stopData.error;
			stopCfg.lines.forEach((lineNum) => {
				const [first, second] = (!failed && stopData.linesData && stopData.linesData[lineNum]) || [];
				const row = document.createElement("div");
				row.className = "zditm-board-row";
				span(row, "zditm-line", lineNum);
				const to = span(row, "zditm-board-to", `${first ? first.trip.headsign.short : stopCfg.direction} `);
				span(to, "zditm-board-stop", stopCfg.short || stopCfg.name);
				if (first) {
					const next = span(row, "zditm-board-next", "");
					next.innerHTML = this.formatNext(first);
				} else {
					span(row, "zditm-board-next zditm-board-none", failed ? "brak danych" : "brak");
				}
				span(row, "zditm-board-later", second ? this.formatClock(second.departure_time.estimated) : "");
				board.appendChild(row);
			});
		});
		return board;
	},

	// "board" and "columns" modes: the next departure, always in minutes.
	formatNext(dep) {
		return dep.departure_time.departing_now
			? this.formatCompactTime(dep)
			: `<span class="${this.statusClass(dep)}">${this.minutesUntil(dep.departure_time.estimated)} min</span>`;
	},

	statusClass(dep) {
		if (!dep.departure_time.real_time) return "zditm-chip-sched";
		const delay = this.delayMinutes(dep);
		return delay >= 2 ? "zditm-chip-late" : (delay <= -2 ? "zditm-chip-early" : "zditm-chip-live");
	},

	buildStopBlock(stopCfg, stopData) {
		const block = document.createElement("div");
		block.className = stopCfg.divider ? "zditm-stop zditm-divided" : "zditm-stop";

		const title = document.createElement("div");
		title.className = "zditm-stop-title";
		title.innerHTML = `${stopCfg.name} <span class="zditm-direction">→ ${stopCfg.direction}</span>`;
		block.appendChild(title);

		if (!stopData || stopData.error) {
			const errEl = document.createElement("div");
			errEl.className = "zditm-error small dimmed";
			errEl.innerHTML = stopData && stopData.error ? `Błąd: ${stopData.error}` : "Brak danych";
			block.appendChild(errEl);
			return block;
		}

		const linesData = stopData.linesData || {};
		const hasAny = Object.keys(linesData).some((k) => linesData[k].length > 0);

		if (!hasAny) {
			const noneEl = document.createElement("div");
			noneEl.className = "zditm-error small dimmed";
			noneEl.innerHTML = "Brak najbliższych odjazdów";
			block.appendChild(noneEl);
			return block;
		}

		const table = document.createElement("table");
		table.className = "zditm-table small";

		if (this.config.displayMode === "detailed") {
			this.appendDetailedRows(table, stopCfg, linesData);
		} else if (this.config.displayMode === "columns") {
			this.appendColumnRows(table, stopCfg, linesData);
		} else if (this.config.displayMode === "absolute") {
			this.appendChipRows(table, stopCfg, linesData, (dep) => this.formatAbsoluteTime(dep));
		} else {
			this.appendChipRows(table, stopCfg, linesData, (dep) => this.formatCompactTime(dep));
		}

		block.appendChild(table);
		return block;
	},

	// Shared by "compact" and "absolute" modes: one row per line, all its
	// upcoming times rendered as small chips via the given formatter.
	appendChipRows(table, stopCfg, linesData, formatTime) {
		stopCfg.lines.forEach((lineNum) => {
			const deps = linesData[lineNum];
			if (!deps || deps.length === 0) return;

			const row = document.createElement("tr");
			row.className = "zditm-row zditm-row-compact";

			const lineCell = document.createElement("td");
			lineCell.className = "zditm-line-cell";
			lineCell.innerHTML = `<span class="zditm-line">${lineNum}</span>`;
			row.appendChild(lineCell);

			const headsignCell = document.createElement("td");
			headsignCell.className = "zditm-headsign";
			headsignCell.innerHTML = deps[0].trip.headsign.short;
			row.appendChild(headsignCell);

			const timesCell = document.createElement("td");
			timesCell.className = "zditm-times";
			timesCell.innerHTML = deps.map((dep) => formatTime(dep)).join(", ");
			row.appendChild(timesCell);

			table.appendChild(row);
		});
	},

	// "columns" mode: the next departure in minutes, later ones as clock times
	// under each other. The headsign is only shown when it is not the direction
	// in the stop heading, for example for a tram that ends its run early.
	appendColumnRows(table, stopCfg, linesData) {
		const columns = Math.max(...Object.values(this.data_by_stop)
			.flatMap((stop) => Object.values((stop && stop.linesData) || {}))
			.map((deps) => deps.length));

		stopCfg.lines.forEach((lineNum) => {
			const deps = linesData[lineNum];
			if (!deps || deps.length === 0) return;

			const row = document.createElement("tr");
			row.className = "zditm-row zditm-row-columns";
			const cell = (cls, html) => {
				const td = document.createElement("td");
				td.className = cls;
				td.innerHTML = html;
				row.appendChild(td);
			};

			const headsign = deps[0].trip.headsign.short;
			const other = headsign === stopCfg.direction ? "" : ` <span class="zditm-other">→ ${headsign}</span>`;
			cell("zditm-line-cell", `<span class="zditm-line">${lineNum}</span>`);
			cell("zditm-next", this.formatNext(deps[0]) + other);
			for (let i = 1; i < columns; i++) {
				cell("zditm-later", deps[i] ? this.formatClock(deps[i].departure_time.estimated) : "");
			}
			table.appendChild(row);
		});
	},

	// Detailed mode (old behavior): one row per individual departure,
	// flattened across this stop's lines and sorted chronologically.
	appendDetailedRows(table, stopCfg, linesData) {
		const flat = Object.values(linesData)
			.flat()
			.sort((a, b) => new Date(a.departure_time.estimated) - new Date(b.departure_time.estimated))
			.slice(0, this.config.detailedMaxRows || 6);

		flat.forEach((dep) => {
			const row = document.createElement("tr");
			row.className = "zditm-row";

			const lineCell = document.createElement("td");
			lineCell.className = "zditm-line-cell";
			lineCell.innerHTML = `<span class="zditm-line">${dep.line.number}</span>`;
			row.appendChild(lineCell);

			const headsignCell = document.createElement("td");
			headsignCell.className = "zditm-headsign";
			headsignCell.innerHTML = dep.trip.headsign.short;
			row.appendChild(headsignCell);

			const timeCell = document.createElement("td");
			timeCell.className = "zditm-time";

			if (dep.departure_time.departing_now) {
				timeCell.innerHTML = `<span class="zditm-now">&gt;&gt;&gt;</span>`;
			} else {
				const minutes = this.minutesUntil(dep.departure_time.estimated);
				const clock = this.formatClock(dep.departure_time.estimated);
				let delayHtml = "";

				if (dep.departure_time.real_time) {
					const delay = this.delayMinutes(dep);
					if (delay >= 2) {
						delayHtml = `<span class="zditm-delay zditm-late">+${delay}′</span>`;
					} else if (delay <= -2) {
						delayHtml = `<span class="zditm-delay zditm-early">${delay}′</span>`;
					} else {
						delayHtml = `<span class="zditm-delay zditm-ontime">•</span>`;
					}
				}

				timeCell.innerHTML = `${minutes}′ <span class="zditm-clock dimmed xsmall">(${clock})</span> ${delayHtml}`;
			}
			row.appendChild(timeCell);

			table.appendChild(row);
		});
	}
});
