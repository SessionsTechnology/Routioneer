<template>
  <section class="about-wrap">
    <div class="card card-pad">
      <h1 class="about-title">About Routioneer</h1>
      <p class="about-lead">
        Routioneer is a self-hosted web app for families, classrooms, churches, and small groups to share devices, track daily screen time, and manage chores.
      </p>

      <div class="about-points">
        <div>
          <h2>Shared items &amp; timers</h2>
          <p>People check shared devices in and out on their own. Timed items count down against each day’s allowance and stay accurate across restarts.</p>
        </div>
        <div>
          <h2>Chores &amp; rewards</h2>
          <p>Assigned chores show up right on each person’s profile. Parents can review submissions, award extra minutes, or require chores before checking out devices.</p>
        </div>
        <div>
          <h2>Self-hosted data</h2>
          <p>Everything is stored locally in this installation and can be exported or restored as a single JSON backup from Admin.</p>
        </div>
      </div>

      <div class="about-foot">
        <router-link to="/" class="btn btn-secondary">← Back home</router-link>
      </div>
    </div>
  </section>
</template>

<style scoped>
.about-wrap {
  max-width: 680px;
  margin: 12px auto 0;
}

.about-title {
  margin: 0 0 10px;
  font-size: 1.65rem;
  font-weight: 700;
}

.about-lead {
  margin: 0 0 24px;
  color: var(--text-secondary);
  font-size: 1rem;
}

.about-points {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 20px 0;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

.about-points h2 {
  margin: 0 0 4px;
  font-size: 1rem;
  font-weight: 700;
}

.about-points p {
  margin: 0;
  font-size: 0.94rem;
  color: var(--text-secondary);
}

.about-foot {
  margin-top: 20px;
}
</style>
