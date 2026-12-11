const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const apiModule = require('../api/index.js');

function findRoute(routePath, method) {
  return apiModule.app._router.stack.find((entry) => {
    return entry?.route?.path === routePath && entry.route.methods[method];
  });
}

function createJsonRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

async function runRoute(layer, req, res) {
  const stack = layer.route.stack;
  await new Promise((resolve, reject) => {
    const dispatch = (index, error) => {
      if (error) return reject(error);
      const item = stack[index];
      if (!item) return resolve();
      try {
        const result = item.handle(req, res, (nextError) => dispatch(index + 1, nextError));
        Promise.resolve(result)
          .then(() => {
            if (index === stack.length - 1) resolve();
          })
          .catch(reject);
      } catch (routeError) {
        reject(routeError);
      }
    };
    dispatch(0);
  });
}

function tokenHeaders(payload) {
  return {
    authorization: `Bearer ${apiModule.__generateToken(payload)}`
  };
}

test('GET /api/projects calcola il matching dal profilo dello studente', async (t) => {
  const studentId = '11111111-1111-4111-8111-111111111111';
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      if (statement.startsWith('SELECT skills, interests FROM network_profiles')) {
        assert.deepEqual(params, [studentId]);
        return { rows: [{ skills: ['MRV'], interests: ['suolo'] }] };
      }
      if (statement.includes('FROM network_opportunities o')) {
        assert.equal(params[0], studentId);
        assert.equal(params[1], null);
        assert.equal(params[2], false);
        return {
          rows: [{
            id: 'project-1',
            title: 'Monitoraggio carbonio nei suoli',
            type: 'tesi',
            organization: 'Azienda Agricola Unitus',
            organizationType: 'partner',
            sector: 'Agricoltura',
            location: 'Viterbo',
            description: 'Definizione del protocollo di monitoraggio.',
            skills: ['MRV', 'GIS'],
            interests: ['Suolo'],
            duration: '4 mesi',
            commitment: '8 ore/settimana',
            workMode: 'hybrid',
            acceptsApplications: true,
            isPublished: true,
            hasApplied: false,
            applicationsCount: 0,
            canManage: false
          }]
        };
      }
      throw new Error(`Query inattesa: ${statement}`);
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects', 'get');
  assert.ok(layer, 'route GET /api/projects non trovata');
  const req = {
    headers: tokenHeaders({
      userId: studentId,
      email: 'student@example.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
      role: 'student'
    })
  };
  const res = createJsonRes();
  await runRoute(layer, req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.actor.role, 'student');
  assert.equal(res.body.profile.isComplete, true);
  assert.equal(res.body.projects[0].matchScore, 80);
  assert.deepEqual(res.body.projects[0].matchedSkills, ['MRV']);
});

test('POST /api/projects consente al docente di creare una proposta in bozza', async (t) => {
  const teacherId = '22222222-2222-4222-8222-222222222222';
  let insertParams = null;
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      assert.match(statement, /^INSERT INTO network_opportunities/);
      insertParams = params;
      return {
        rows: [{
          id: 'project-teacher-1',
          title: params[0],
          type: params[1],
          organization: params[2],
          organizationType: params[3],
          sector: params[4],
          location: params[5],
          description: params[6],
          skills: params[7],
          interests: params[8],
          duration: params[9],
          commitment: params[10],
          workMode: params[11],
          contactEmail: params[12],
          deadline: params[13],
          supervisorId: params[14],
          acceptsApplications: params[15],
          isPublished: false,
          applicationsCount: 0
        }]
      };
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects', 'post');
  assert.ok(layer, 'route POST /api/projects non trovata');
  const req = {
    headers: tokenHeaders({
      id: teacherId,
      email: 'teacher@example.com',
      name: 'Mario Rossi',
      role: 'teacher'
    }),
    body: {
      title: 'Bilancio del carbonio di filiera',
      type: 'lavoro',
      organization: 'Terre Unitus',
      organizationType: 'partner',
      sector: 'Cereali',
      location: 'Lazio',
      description: 'Una sfida concreta per gli studenti.',
      skills: ['LCA', 'Analisi dati', 'lca'],
      interests: 'Carbon accounting, filiere',
      duration: '5 mesi',
      commitment: '6 ore/settimana',
      workMode: 'hybrid',
      contactEmail: 'teacher@example.com',
      acceptsApplications: true
    }
  };
  const res = createJsonRes();
  await runRoute(layer, req, res);

  assert.equal(res.statusCode, 201);
  assert.equal(insertParams[14], teacherId);
  assert.deepEqual(insertParams[7], ['LCA', 'Analisi dati']);
  assert.equal(res.body.isPublished, false);
  assert.equal(res.body.canManage, true);
});

test('POST /api/projects consente anche a uno studente di proporre un progetto', async (t) => {
  const studentId = '55555555-5555-4555-8555-555555555555';
  let insertParams = null;
  let proposerParams = null;
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      if (/^INSERT INTO network_opportunity_applications/.test(statement)) {
        assert.match(statement, /'accepted'/);
        proposerParams = params;
        return { rows: [] };
      }
      assert.match(statement, /^INSERT INTO network_opportunities/);
      insertParams = params;
      return {
        rows: [{
          id: 'student-project-1', title: params[0], type: params[1], organization: params[2],
          organizationType: params[3], sector: params[4], location: params[5], description: params[6],
          skills: params[7], interests: params[8], duration: params[9], commitment: params[10],
          workMode: params[11], contactEmail: params[12], deadline: params[13],
          supervisorId: params[15], acceptsApplications: params[16], isPublished: false
        }]
      };
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects', 'post');
  const req = {
    headers: tokenHeaders({ userId: studentId, email: 'student@example.com', role: 'student' }),
    body: {
      title: 'Project work studente', organization: 'Azienda Agricola',
      description: 'Proposta presentata da uno studente.', skills: ['GIS']
    }
  };
  const res = createJsonRes();
  await runRoute(layer, req, res);

  assert.equal(res.statusCode, 201);
  assert.equal(insertParams[14], null, 'uno studente non viene registrato come docente creatore');
  assert.equal(insertParams[18], studentId, 'la proposta viene associata all\'utente');
  assert.deepEqual(proposerParams, ['student-project-1', studentId], 'lo studente proponente entra nel matching');
  assert.equal(res.body.canManage, true);
});

test('POST /api/projects consente a un referente guest di proporre un progetto', async (t) => {
  const guestId = '66666666-6666-4666-8666-666666666666';
  let insertParams = null;
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      assert.match(statement, /^INSERT INTO network_opportunities/);
      insertParams = params;
      return {
        rows: [{
          id: 'guest-project-1', title: params[0], type: params[1], organization: params[2],
          organizationType: params[3], sector: params[4], location: params[5], description: params[6],
          skills: params[7], interests: params[8], duration: params[9], commitment: params[10],
          workMode: params[11], contactEmail: params[12], deadline: params[13],
          supervisorId: params[15], acceptsApplications: params[16], isPublished: false
        }]
      };
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects', 'post');
  const req = {
    headers: tokenHeaders({ userId: guestId, email: 'partner@example.com', role: 'guest' }),
    body: {
      title: 'Sfida del partner', organization: 'Partner Carbon Farm',
      description: 'Proposta presentata da un referente partner.', organizationType: 'partner'
    }
  };
  const res = createJsonRes();
  await runRoute(layer, req, res);

  assert.equal(res.statusCode, 201);
  assert.equal(insertParams[14], null);
  assert.equal(insertParams[18], guestId);
  assert.equal(res.body.canManage, true);
});

test('POST /api/projects/:id/tutor-requests consente allo studente di chiedere un docente', async (t) => {
  const studentId = '77777777-7777-4777-8777-777777777777';
  const teacherId = '88888888-8888-4888-8888-888888888888';
  const calls = [];
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push(statement);
      if (statement.startsWith('SELECT id FROM network_opportunities')) return { rows: [{ id: 'student-project' }] };
      assert.match(statement, /^INSERT INTO project_tutor_requests/);
      assert.deepEqual(params.slice(0, 4), ['student-project', teacherId, studentId, 'student_tutor']);
      return { rows: [{ id: 'tutor-request-1', status: 'pending' }] };
    }
  });
  t.after(() => apiModule.__setPool(null));
  const layer = findRoute('/api/projects/:id/tutor-requests', 'post');
  const req = { params: { id: 'student-project' }, headers: tokenHeaders({ userId: studentId, role: 'student' }), body: { teacherId, message: 'Mi aiuti?' } };
  const res = createJsonRes();
  await runRoute(layer, req, res);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.status, 'pending');
  assert.equal(calls.length, 2);
});

test('PATCH /api/projects/tutor-requests/:id consente al docente di accettare', async (t) => {
  const teacherId = '99999999-9999-4999-8999-999999999999';
  let updatedProject = false;
  apiModule.__setPool({
    async query(sql) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      if (statement.startsWith('SELECT r.id')) return { rows: [{ id: 'request-1', teacherId, requestType: 'student_tutor', projectId: 'project-1', ownerUserId: 'student-1' }] };
      if (statement.startsWith('UPDATE project_tutor_requests')) return { rows: [{ id: 'request-1', status: 'accepted' }] };
      if (statement.startsWith('UPDATE network_opportunities')) { updatedProject = true; return { rows: [] }; }
      throw new Error(`Query inattesa: ${statement}`);
    }
  });
  t.after(() => apiModule.__setPool(null));
  const layer = findRoute('/api/projects/tutor-requests/:id', 'patch');
  const req = { params: { id: 'request-1' }, headers: tokenHeaders({ id: teacherId, role: 'teacher' }), body: { status: 'accepted' } };
  const res = createJsonRes();
  await runRoute(layer, req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'accepted');
  assert.equal(updatedProject, true);
});

test('GET /api/projects/tutor-requests/inbox espone le richieste al docente', async (t) => {
  const teacherId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      assert.match(statement, /^SELECT r\.id/);
      assert.deepEqual(params, [teacherId]);
      return { rows: [{
        id: 'request-inbox-1', projectId: 'project-1', projectTitle: 'Progetto studente',
        organization: 'Azienda', message: 'Mi aiuti?', status: 'pending',
        studentId: 'student-1', studentFirstName: 'Ada', studentLastName: 'Lovelace', studentEmail: 'ada@example.com'
      }] };
    }
  });
  t.after(() => apiModule.__setPool(null));
  const layer = findRoute('/api/projects/tutor-requests/inbox', 'get');
  assert.ok(layer, 'route inbox tutor non trovata');
  const req = { headers: tokenHeaders({ id: teacherId, role: 'teacher' }) };
  const res = createJsonRes();
  await runRoute(layer, req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body[0].student.fullName, 'Ada Lovelace');
  assert.equal(res.body[0].canRespond, true);
});

test('POST admin opportunità salva tutti i campi del progetto', async (t) => {
  const supervisorId = '33333333-3333-4333-8333-333333333333';
  let insertParams = null;
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      if (statement.startsWith('INSERT INTO network_opportunities')) {
        insertParams = params;
        return {
          rows: [{
            id: 'admin-project-1',
            title: params[0],
            type: params[1],
            organization: params[2],
            organizationType: params[3],
            sector: params[4],
            location: params[5],
            description: params[6],
            skills: params[7],
            interests: params[8],
            duration: params[9],
            commitment: params[10],
            workMode: params[11],
            applyUrl: params[12],
            contactEmail: params[13],
            deadline: params[14],
            supervisorId: params[15],
            acceptsApplications: params[17],
            isPublished: params[18]
          }]
        };
      }
      if (statement.includes('FROM faculty WHERE id = $1')) {
        assert.deepEqual(params, [supervisorId]);
        return { rows: [{ name: 'Prof. Mario Rossi' }] };
      }
      throw new Error(`Query inattesa: ${statement}`);
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/admin/network/opportunities', 'post');
  assert.ok(layer, 'route POST admin opportunità non trovata');
  const req = {
    headers: tokenHeaders({ role: 'admin' }),
    body: {
      title: 'MRV per aziende agricole',
      type: 'lavoro',
      organization: 'Carbon Farm Lab',
      organizationType: 'partner',
      sector: 'Agricoltura',
      location: 'Viterbo',
      description: 'Applicazione operativa di un protocollo MRV.',
      skills: 'MRV, GIS, mrv',
      interests: ['Suolo', 'Carbon accounting'],
      duration: '4 mesi',
      commitment: '8 ore/settimana',
      workMode: 'hybrid',
      supervisorTeacherId: supervisorId,
      acceptsApplications: true,
      isPublished: true
    }
  };
  const res = createJsonRes();
  await runRoute(layer, req, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(insertParams[7], ['MRV', 'GIS']);
  assert.deepEqual(insertParams[8], ['Suolo', 'Carbon accounting']);
  assert.equal(insertParams[15], supervisorId);
  assert.equal(res.body.supervisor.name, 'Prof. Mario Rossi');
  assert.equal(res.body.isPublished, true);
});

test('PATCH candidatura progetto consente all admin di aggiornarne lo stato', async (t) => {
  const applicationId = '44444444-4444-4444-8444-444444444444';
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      assert.match(statement, /^UPDATE network_opportunity_applications/);
      assert.deepEqual(params, [applicationId, 'accepted']);
      return { rows: [{ id: applicationId, status: 'accepted', updatedAt: '2026-07-31T10:00:00.000Z' }] };
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects/applications/:id', 'patch');
  assert.ok(layer, 'route PATCH candidatura progetto non trovata');
  const req = {
    headers: tokenHeaders({ role: 'admin' }),
    params: { id: applicationId },
    body: { status: 'accepted' }
  };
  const res = createJsonRes();
  await runRoute(layer, req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'accepted');
});

test('la pagina Progetti è integrata nelle aree studenti e docenti', () => {
  const projectPage = fs.readFileSync(path.join(__dirname, '..', 'learn', 'projects.html'), 'utf8');
  const studentDashboard = fs.readFileSync(path.join(__dirname, '..', 'learn', 'index.html'), 'utf8');
  const teacherDashboard = fs.readFileSync(path.join(__dirname, '..', 'teachers', 'index.html'), 'utf8');
  const adminDashboard = fs.readFileSync(path.join(__dirname, '..', 'admin', 'index.html'), 'utf8');

  assert.match(projectPage, /localStorage\.getItem\('learnToken'\)/);
  assert.match(projectPage, /localStorage\.getItem\('teacherToken'\)/);
  assert.match(projectPage, /\/api\/projects/);
  assert.match(studentDashboard, /href="\/learn\/projects\.html">Progetti/);
  assert.match(teacherDashboard, /href="\/learn\/projects\.html\?role=teacher"/);
  assert.match(adminDashboard, /data-section="projects"/);
  assert.match(adminDashboard, /<section id="projects">/);
  assert.match(adminDashboard, /id="opportunity-supervisor"/);
  assert.match(adminDashboard, /\/api\/projects\/applications\/\$\{select\.dataset\.opApplicationStatus\}/);
  assert.match(projectPage, /\['student', 'teacher', 'guest', 'admin'\]\.includes\(actor\.role\)/);
  assert.match(projectPage, /Referente ospite/);
});

test('GET /api/projects/dashboard riassume il matching studente–docente–partner per il docente', async (t) => {
  const teacherId = '22222222-2222-4222-8222-222222222222';
  const queries = [];
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      queries.push(statement);
      if (statement.includes('FROM network_opportunities o')) {
        assert.equal(params[0], false);
        assert.equal(params[1], teacherId);
        return {
          rows: [
            {
              id: 'p1', title: 'Carbonio nei suoli', type: 'tesi', organization: 'Terre Unitus',
              organizationType: 'partner', skills: ['MRV', 'GIS'], interests: ['suolo'],
              workMode: 'hybrid', isPublished: true, acceptsApplications: true,
              partnerId: 'partner-1', partnerName: 'Terre Unitus', partnerUserId: 'guest-1',
              partnerStatus: 'accepted', partnerUserName: 'Rita Verdi',
              supervisorId: teacherId, supervisorName: 'Mario Rossi', canManage: true
            },
            {
              id: 'p2', title: 'Biochar in vigneto', type: 'lavoro', organization: 'Cantina Sud',
              organizationType: 'partner', skills: ['LCA'], interests: [],
              workMode: 'remote', isPublished: true, acceptsApplications: true,
              partnerId: null, supervisorId: null, canManage: false
            }
          ]
        };
      }
      if (statement.includes('FROM network_opportunity_applications a')) {
        assert.deepEqual(params[0], ['p1', 'p2']);
        return {
          rows: [
            { projectId: 'p1', id: 'a1', status: 'accepted', userId: 's1', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', skills: ['MRV'], interests: ['suolo'] },
            { projectId: 'p2', id: 'a2', status: 'submitted', userId: 's2', firstName: 'Alan', lastName: 'Turing', email: 'alan@example.com', skills: [], interests: [] }
          ]
        };
      }
      if (statement.includes('FROM project_tutor_requests r')) {
        return { rows: [{ projectId: 'p2', id: 'r1', status: 'pending', requestType: 'student_tutor', teacherId: 't2', teacherName: 'Lucia Bianchi' }] };
      }
      if (statement.includes('FROM users u JOIN network_profiles np')) {
        return {
          rows: [
            { userId: 's1', firstName: 'Ada', lastName: 'Lovelace', skills: ['MRV'], interests: ['suolo'] },
            { userId: 's3', firstName: 'Grace', lastName: 'Hopper', skills: ['lca'], interests: [] },
            { userId: 's4', firstName: 'Nessun', lastName: 'Match', skills: ['Python'], interests: [] }
          ]
        };
      }
      throw new Error(`Query inattesa: ${statement}`);
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects/dashboard', 'get');
  assert.ok(layer, 'route GET /api/projects/dashboard non trovata');
  const req = { headers: tokenHeaders({ id: teacherId, email: 'mario@example.com', name: 'Mario Rossi', role: 'teacher' }) };
  const res = createJsonRes();
  await runRoute(layer, req, res);

  assert.equal(res.statusCode, 200);
  const [p1, p2] = res.body.projects;
  assert.equal(p1.stage, 'matched');
  assert.equal(p1.students[0].email, 'ada@example.com');
  assert.equal(p1.partner.status, 'accepted');
  assert.deepEqual(p1.suggestions, []);
  assert.equal(p2.stage, 'matching');
  assert.equal(p2.students[0].email, null, 'email nascosta sui progetti non seguiti');
  assert.deepEqual(p2.gaps.sort(), ['no_partner', 'no_student', 'no_supervisor']);
  assert.deepEqual(p2.suggestions.map((item) => item.name), ['Grace Hopper']);
  assert.equal(res.body.summary.matched, 1);
  assert.equal(res.body.summary.studentsAssigned, 1);
  assert.equal(res.body.summary.applicationsPending, 1);
  assert.equal(res.body.summary.tutorRequestsPending, 1);
  assert.equal(res.body.teachers.find((item) => item.id === teacherId).supervised, 1);
  assert.equal(res.body.teachers.find((item) => item.id === 't2').pendingTutorRequests, 1);
  assert.equal(res.body.partners[0].accepted, 1);
});

test('GET /api/projects/dashboard non è accessibile agli studenti', async (t) => {
  apiModule.__setPool({ async query() { throw new Error('nessuna query attesa'); } });
  t.after(() => apiModule.__setPool(null));
  const layer = findRoute('/api/projects/dashboard', 'get');
  const req = { headers: tokenHeaders({ userId: '11111111-1111-4111-8111-111111111111', role: 'student' }) };
  const res = createJsonRes();
  await runRoute(layer, req, res);
  assert.equal(res.statusCode, 403);
});

test('la dashboard matching è raggiungibile da docenti e admin', () => {
  const projectPage = fs.readFileSync(path.join(__dirname, '..', 'learn', 'projects.html'), 'utf8');
  const teacherDashboard = fs.readFileSync(path.join(__dirname, '..', 'teachers', 'index.html'), 'utf8');
  const adminDashboard = fs.readFileSync(path.join(__dirname, '..', 'admin', 'index.html'), 'utf8');
  assert.match(projectPage, /data-view="dashboard"/);
  assert.match(projectPage, /\/api\/projects\/dashboard/);
  assert.match(projectPage, /localStorage\.getItem\('adminToken'\)/);
  assert.match(teacherDashboard, /projects\.html\?role=teacher&view=dashboard/);
  assert.match(adminDashboard, /projects\.html\?role=admin&view=dashboard/);
});

test('POST /api/projects/:id/applications: il coordinamento aggiunge uno studente non candidato', async (t) => {
  const projectId = '77777777-7777-4777-8777-777777777777';
  const studentId = '88888888-8888-4888-8888-888888888888';
  let insertParams = null;
  apiModule.__setPool({
    async query(sql, params = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      if (/^SELECT id FROM network_opportunities/.test(statement)) return { rows: [{ id: projectId }] };
      if (/^SELECT id FROM users/.test(statement)) return { rows: [{ id: studentId }] };
      if (/^INSERT INTO network_opportunity_applications/.test(statement)) {
        insertParams = params;
        return { rows: [{ id: 'app-1', status: params[3] }] };
      }
      throw new Error(`Query inattesa: ${statement}`);
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects/:id/applications', 'post');
  assert.ok(layer, 'route POST aggiunta studente non trovata');
  const res = createJsonRes();
  await runRoute(layer, { headers: tokenHeaders({ role: 'admin' }), params: { id: projectId }, body: { userId: studentId } }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(insertParams, [projectId, studentId, 'Aggiunto dal coordinamento', 'accepted']);
});

test('DELETE /api/projects/applications/:id: un docente che non segue il progetto non può togliere studenti', async (t) => {
  const teacherId = '99999999-9999-4999-8999-999999999999';
  let deleted = false;
  apiModule.__setPool({
    async query(sql) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      if (/^SELECT opportunity_id/.test(statement)) return { rows: [{ projectId: 'p-1' }] };
      if (/^SELECT id FROM network_opportunities/.test(statement)) return { rows: [] };
      if (/^DELETE/.test(statement)) { deleted = true; return { rows: [] }; }
      throw new Error(`Query inattesa: ${statement}`);
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects/applications/:id', 'delete');
  assert.ok(layer, 'route DELETE candidatura non trovata');
  const res = createJsonRes();
  await runRoute(layer, { headers: tokenHeaders({ id: teacherId, role: 'teacher' }), params: { id: 'app-1' } }, res);

  assert.equal(res.statusCode, 403);
  assert.equal(deleted, false);
});

test('GET /api/projects/matches: lo studente vede il proprio progetto con tutor, azienda e compagni, senza email', async (t) => {
  const me = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  apiModule.__setPool({
    async query(sql) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      if (/FROM network_opportunities o/.test(statement)) {
        return { rows: [{
          id: 'p1', title: 'Vino carbon neutral', type: 'lavoro', organization: 'Cantina', organizationType: 'external',
          isPublished: true, createdByUserId: 'other', partnerId: null, supervisorId: 'f1', supervisorName: 'Dr.ssa Chiriacò'
        }, {
          id: 'p2', title: 'Oliveti', type: 'lavoro', organization: 'Pangea', isPublished: true, partnerId: null, supervisorId: null
        }] };
      }
      if (/FROM network_opportunity_applications a/.test(statement)) {
        return { rows: [
          { projectId: 'p1', userId: me, status: 'accepted', firstName: 'Luigi', lastName: 'Gangitano' },
          { projectId: 'p1', userId: 'other', status: 'accepted', firstName: 'Mauro', lastName: 'Negri' },
          { projectId: 'p2', userId: 'third', status: 'submitted', firstName: 'Chiara', lastName: 'Radocchia' }
        ] };
      }
      if (/FROM project_tutor_requests/.test(statement)) return { rows: [{ projectId: 'p2', status: 'pending' }] };
      throw new Error(`Query inattesa: ${statement}`);
    }
  });
  t.after(() => apiModule.__setPool(null));

  const layer = findRoute('/api/projects/matches', 'get');
  assert.ok(layer, 'route GET abbinamenti non trovata');
  const res = createJsonRes();
  await runRoute(layer, { headers: tokenHeaders({ userId: me, email: 'luigi@example.com', role: 'student' }) }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.mine.length, 1);
  const mine = res.body.mine[0];
  assert.equal(mine.stage, 'matched');
  assert.equal(mine.supervisor.name, 'Dr.ssa Chiriacò');
  assert.equal(mine.company.name, 'Cantina');
  assert.deepEqual(mine.team.map((member) => [member.name, member.isMe, member.isProposer]), [['Luigi Gangitano', true, false], ['Mauro Negri', false, true]]);
  assert.ok(!JSON.stringify(res.body).includes('@'), 'nessuna email nella risposta');
  const other = res.body.projects.find((project) => project.id === 'p2');
  assert.equal(other.stage, 'matching');
  assert.equal(other.tutorPending, true);
  assert.equal(other.applicantsCount, 1);
  assert.deepEqual(other.team, [], 'i candidati non ancora accettati non compaiono per nome');
  assert.equal(mine.applicantsCount, 0);
});
