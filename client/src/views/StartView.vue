<template>
  <section class="start-page">
    <header class="start-hero">
      <h1 class="start-title">Shared devices, daily timers, and chores.</h1>
      <p class="start-lead">
        Open the family board to borrow or return shared items and check off chores.
        Open parent admin to approve chores and adjust daily limits.
      </p>
    </header>

    <div class="start-cards">
      <router-link id="start-family-board" to="/checkout" class="card dest-card dest-card--primary">
        <div class="dest-card__body">
          <span class="tag tag-green">For everyone</span>
          <h2>Family board</h2>
          <p>Choose your name, check off chores, see today’s time left, and borrow or return shared items.</p>
        </div>
        <div class="dest-card__foot">
          <span>Open family board</span>
          <span aria-hidden="true">→</span>
        </div>
      </router-link>

      <router-link id="start-parent-admin" to="/admin" class="card dest-card">
        <div class="dest-card__body">
          <span class="tag tag-neutral">For parents &amp; admins</span>
          <h2>Parent admin</h2>
          <p>Approve completed chores, adjust today’s timers, and manage people, items, chores, and schedules.</p>
        </div>
        <div class="dest-card__foot">
          <span>Open parent admin</span>
          <span aria-hidden="true">→</span>
        </div>
      </router-link>
    </div>

    <div class="start-steps">
      <div class="step">
        <span class="step__num">1</span>
        <div>
          <h3>Borrow and return items</h3>
          <p>Only one person can check out an item at a time. Timed devices count down automatically.</p>
        </div>
      </div>
      <div class="step">
        <span class="step__num">2</span>
        <div>
          <h3>Check off chores</h3>
          <p>Finish assigned chores before borrowing devices, and earn extra minutes once approved.</p>
        </div>
      </div>
      <div class="step">
        <span class="step__num">3</span>
        <div>
          <h3>Everything stays synced</h3>
          <p>Timers and chore updates appear live across every tablet, phone, or computer on your network.</p>
        </div>
      </div>
    </div>

    <footer class="start-foot">
      <span class="subtle">Self-hosted · Data stays on this server</span>
      <router-link to="/about" class="about-link">About Routioneer</router-link>
    </footer>
  </section>
</template>

<style scoped>
.start-page {
  display: flex;
  flex-direction: column;
  gap: 32px;
  padding-top: 16px;
}

.start-hero {
  max-width: 660px;
}

.start-title {
  margin: 0 0 12px;
  font-size: clamp(1.9rem, 4vw, 2.75rem);
  font-weight: 700;
  line-height: 1.12;
  letter-spacing: -0.025em;
}

.start-lead {
  margin: 0;
  font-size: 1.05rem;
  color: var(--text-secondary);
  line-height: 1.58;
}

.start-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
}

.dest-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  transition: transform 0.12s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.dest-card:hover {
  transform: translateY(-2px);
  border-color: var(--accent);
  box-shadow: var(--shadow-md);
}

.dest-card--primary {
  border-color: var(--accent-border);
}

.dest-card__body {
  padding: 24px;
}

.dest-card__body h2 {
  margin: 12px 0 8px;
  font-size: 1.45rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.dest-card__body p {
  margin: 0;
  color: var(--text-secondary);
  font-size: 0.95rem;
}

.dest-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 24px;
  border-top: 1px solid var(--border);
  font-weight: 600;
  font-size: 0.94rem;
  color: var(--accent);
}

.start-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 24px;
  padding-top: 28px;
  border-top: 1px solid var(--border);
}

.step {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.step__num {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  font-size: 0.82rem;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 2px;
}

.step h3 {
  margin: 0 0 4px;
  font-size: 0.98rem;
  font-weight: 700;
}

.step p {
  margin: 0;
  font-size: 0.9rem;
  color: var(--text-secondary);
}

.start-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 12px;
  font-size: 0.88rem;
}

.about-link {
  color: var(--accent);
  font-weight: 600;
}

.about-link:hover {
  text-decoration: underline;
}

@media (max-width: 760px) {
  .start-cards,
  .start-steps {
    grid-template-columns: 1fr;
  }
}
</style>
