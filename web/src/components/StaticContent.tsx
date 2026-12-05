export function Explanations() {
  return (
    <>
      <details className="data-info">
        <summary>Scoring & data</summary>
        <p>
          Each revealed pick contributes its role-specific normalized matchup or
          synergy delta. Effects are adjusted by games ÷ (games + 1,000),
          multiplied by your Settings role weights, then added. Unknown slots
          contribute nothing. Candidates with missing active pair data are left
          unranked. A 0× role weight ignores that slot. “Include base WR” adds
          the candidate's overall win rate above 50%.
        </p>
        <p>
          Team draft edge scores each team from its own perspective. It counts
          each teammate synergy pair once and includes every matchup across the
          two teams. Both totals account for your selected preview or locked
          pick. Synergy pairs use the average of their two role weights. Enable
          base strength to include each teammate’s base win rate above 50%.
          A team total requires data for every matchup that counts.
        </p>
        <p>
          This score ranks draft fit. Adding pair effects has not been validated
          as a prediction of game win probability. Pair samples overlap, and the
          fixed sample adjustment is a conservative setting rather than a fitted
          model.
        </p>
        <p>
          Blindability ranks dynamic counterpick safety from 0 to 100 within
          your role across the enemy roles that are still open. For each open
          enemy role, it estimates expected worst-case counter downside from
          your noise-corrected matchup spread and mean, assuming deliberate
          counterpicking from an enemy pool (5 champions in lane, 2 cross-role).
          Scores update as enemy roles lock in and clear once all five enemies
          are revealed. Base win rate and teammate synergy do not affect this
          score.
        </p>
        <p id="data-details">
          Draft stats come from a saved, non-live snapshot.
        </p>
      </details>
      <footer>
        <div className="footer-meta">
          <span>DraftEdge</span>
          <span>
            <a href="mailto:contact@draftedge.website">Contact</a> ·{' '}
            <a href="privacy.html">Privacy</a> ·{' '}
            <a href="terms.html">Terms</a> ·{' '}
            <a href={import.meta.env.VITE_DRAFTEDGE_SOURCE_URL}>Source</a> ·{' '}
            <a href="license.txt">License</a>
          </span>
        </div>
        <p className="riot-legal">
          DraftEdge isn't endorsed by Riot Games and doesn't reflect the views
          or opinions of Riot Games or anyone officially involved in producing
          or managing Riot Games properties. Riot Games, and all associated
          properties are trademarks or registered trademarks of Riot Games, Inc.
        </p>
      </footer>
    </>
  );
}

export function MetricHelp() {
  return (
    <>
      <div id="ranking-metrics-help" popover="auto">
        <dl>
          <dt>Blindability</dt>
          <dd id="metric-blindability">
            How safe a champion is against the enemy roles that are still open.
            Updates as enemies lock in; higher means less expected counter risk.
          </dd>
          <dt>Sample Δ</dt>
          <dd id="metric-sample">
            How much Draft Edge could shift because the matchup stats are based
            on a limited number of games.
          </dd>
          <dt>Draft Edge</dt>
          <dd id="metric-score">
            How well a champion fits the picks on the board, based on synergy
            with allies and matchups against enemies.
          </dd>
        </dl>
      </div>
    </>
  );
}

export function CounterMethod() {
  return (
    <>
      <div
        id="remaining-counter-method"
        className="remaining-counter-method"
        popover="auto"
      >
        <p>
          We rank available picks by how common they are in their role, giving
          extra weight to tougher matchups.
        </p>
        <p>
          Cards show sample-adjusted effects. Minimum 5,000 matchup games and
          0.5% role pick share.
        </p>
      </div>
    </>
  );
}
