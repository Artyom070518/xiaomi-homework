// ===== 米之肥美小米暑假作业保卫战 - 云端同步服务 =====
// 零外部依赖，Node.js 内置模块即可运行
// 部署: node server.js

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');

// 确保数据目录存在
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// 简单 KV 文件存储
function readJSON(filename) {
  const fp = path.join(DATA_DIR, filename);
  try { return JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch (e) { return null; }
}
function writeJSON(filename, data) {
  fs.writeFileSync(path.join(DATA_DIR, filename), JSON.stringify(data));
}

// 生成随机码
function genCode(len) {
  return crypto.randomBytes(len).toString('hex').substring(0, len).toUpperCase();
}

// 家庭数据结构
function getFamily(code) {
  return readJSON(`family_${code}.json`);
}
function saveFamily(code, data) {
  writeJSON(`family_${code}.json`, data);
}

// 解析请求体
function parseBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try { resolve(JSON.parse(body)); } catch (e) { resolve({}); }
    });
  });
}

// 响应
function reply(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  // CORS 预检
  if (req.method === 'OPTIONS') {
    reply(res, 204, {}); return;
  }

  const url = new URL(req.url, `http://localhost:${PORT}`);
  const parts = url.pathname.split('/').filter(Boolean);

  try {
    // POST /api/family/create - 创建新家庭
    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'family' && parts[2] === 'create') {
      const code = genCode(6);
      const now = Date.now();
      saveFamily(code, {
        code, createdAt: now, updatedAt: now,
        members: {}, // { deviceId: { name, role, joinedAt } }
        data: {}      // { dateKey: { tasks, battle, sunshine, ... } }
      });
      reply(res, 200, { ok: true, code });
      return;
    }

    // POST /api/family/join - 加入已有家庭
    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'family' && parts[2] === 'join') {
      const body = await parseBody(req);
      const { code, deviceId, name } = body;
      if (!code || !deviceId) { reply(res, 400, { ok: false, error: '缺少参数' }); return; }
      const fam = getFamily(code.toUpperCase());
      if (!fam) { reply(res, 404, { ok: false, error: '家庭码不存在' }); return; }
      if (!fam.members[deviceId]) {
        fam.members[deviceId] = { name: name || '成员', joinedAt: Date.now() };
        fam.updatedAt = Date.now();
        saveFamily(code, fam);
      }
      reply(res, 200, { ok: true, members: Object.keys(fam).length > 0 ? Object.keys(fam.members).length : 0 });
      return;
    }

    // GET /api/data?code=XXX&deviceId=YYY - 拉取全量数据
    if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'data') {
      const code = url.searchParams.get('code');
      const deviceId = url.searchParams.get('deviceId');
      if (!code || !deviceId) { reply(res, 400, { ok: false, error: '缺少参数' }); return; }
      const fam = getFamily(code.toUpperCase());
      if (!fam) { reply(res, 404, { ok: false, error: '家庭不存在' }); return; }
      // 自动注册设备
      if (!fam.members[deviceId]) {
        fam.members[deviceId] = { name: '新设备', joinedAt: Date.now() };
        fam.updatedAt = Date.now();
        saveFamily(code, fam);
      }
      reply(res, 200, { ok: true, data: fam.data, members: fam.members, updatedAt: fam.updatedAt });
      return;
    }

    // POST /api/data/sync - 同步数据（合并写入）
    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'data' && parts[2] === 'sync') {
      const body = await parseBody(req);
      const { code, deviceId, data: newData, lastSyncAt } = body;
      if (!code || !deviceId) { reply(res, 400, { ok: false, error: '缺少参数' }); return; }
      const fam = getFamily(code.toUpperCase());
      if (!fam) { reply(res, 404, { ok: false, error: '家庭不存在' }); return; }
      // 注册设备
      if (!fam.members[deviceId]) {
        fam.members[deviceId] = { name: '成员', joinedAt: Date.now() };
      }
      fam.members[deviceId].lastSyncAt = Date.now();

      // 深度合并数据：按日期 key 合并，以更新时间较新的为准
      if (newData && typeof newData === 'object') {
        for (const dk of Object.keys(newData)) {
          const incoming = newData[dk];
          const existing = fam.data[dk];
          if (!existing) {
            fam.data[dk] = incoming;
          } else {
            // 合并：保留双方的数据，冲突时以 updatedAt 较新的为准
            const incTime = incoming._updatedAt || 0;
            const extTime = existing._updatedAt || 0;
            if (incTime >= extTime) {
              fam.data[dk] = { ...existing, ...incoming };
            } else {
              fam.data[dk] = { ...incoming, ...existing };
            }
            fam.data[dk]._updatedAt = Math.max(incTime, extTime);
          }
        }
      }

      fam.updatedAt = Date.now();
      saveFamily(code, fam);
      reply(res, 200, { ok: true, updatedAt: fam.updatedAt });
      return;
    }

    // 404
    reply(res, 404, { ok: false, error: 'Not Found' });

  } catch (e) {
    console.error('Server error:', e);
    reply(res, 500, { ok: false, error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`同步服务已启动: http://localhost:${PORT}`);
  console.log(`数据目录: ${DATA_DIR}`);
});
