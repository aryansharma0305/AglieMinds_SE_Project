const check = `
if redis.call('HGET', KEYS[1], 'epoch') ~= ARGV[1] or redis.call('HGET', KEYS[1], 'state') ~= 'ready' then return {'error', 'uncertain'} end
`;
export const RESERVE = check + `
local g, s = tonumber(ARGV[2]), tonumber(ARGV[3])
if (g > 0 and redis.call('HGET', KEYS[1], 'disabled_general') == '1') or (s > 0 and redis.call('HGET', KEYS[1], 'disabled_search') == '1') then return {'error', 'quota'} end
if tonumber(redis.call('HGET', KEYS[1], 'general')) + g > tonumber(redis.call('HGET', KEYS[1], 'limit_general')) or tonumber(redis.call('HGET', KEYS[1], 'search')) + s > tonumber(redis.call('HGET', KEYS[1], 'limit_search')) then return {'error', 'quota'} end
redis.call('HINCRBY', KEYS[1], 'general', g)
redis.call('HINCRBY', KEYS[1], 'search', s)
redis.call('HSET', KEYS[2], 'general', g, 'search', s, 'epoch', ARGV[1])
redis.call('PEXPIREAT', KEYS[2], ARGV[4])
return {'ok'}
`;
export const DISPATCH = check + `
local g, s = tonumber(ARGV[2]), tonumber(ARGV[3])
if (g > 0 and redis.call('HGET', KEYS[1], 'disabled_general') == '1') or (s > 0 and redis.call('HGET', KEYS[1], 'disabled_search') == '1') then return {'error', 'quota'} end
if redis.call('HGET', KEYS[2], 'epoch') ~= ARGV[1] then return {'error', 'uncertain'} end
if tonumber(redis.call('HGET', KEYS[2], 'general') or '-1') < g or tonumber(redis.call('HGET', KEYS[2], 'search') or '-1') < s then return {'error', 'ticket'} end
if redis.call('HEXISTS', KEYS[2], 'attempt:' .. ARGV[4]) == 1 then return {'error', 'uncertain'} end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
if now >= tonumber(ARGV[5]) then return {'error', 'day_changed'} end
redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', now - 1000)
if redis.call('ZCARD', KEYS[3]) >= 5 then
 local first = redis.call('ZRANGE', KEYS[3], 0, 0, 'WITHSCORES')
 return {'wait', tostring(tonumber(first[2]) + 1001 - now)}
end
redis.call('ZADD', KEYS[3], now, ARGV[4])
redis.call('PEXPIRE', KEYS[3], 2000)
redis.call('HSET', KEYS[2], 'attempt:' .. ARGV[4], 1)
local rg = redis.call('HINCRBY', KEYS[2], 'general', -g)
local rs = redis.call('HINCRBY', KEYS[2], 'search', -s)
return {'ok', tostring(rg), tostring(rs)}
`;
export const REFUND = check + `
if redis.call('HGET', KEYS[2], 'epoch') ~= ARGV[1] or redis.call('HGET', KEYS[2], 'attempt:' .. ARGV[4]) ~= '1' then return {'error', 'uncertain'} end
redis.call('HSET', KEYS[2], 'attempt:' .. ARGV[4], 2)
local g = redis.call('HINCRBY', KEYS[2], 'general', tonumber(ARGV[2]))
local s = redis.call('HINCRBY', KEYS[2], 'search', tonumber(ARGV[3]))
return {'ok', tostring(g), tostring(s)}
`;
export const RELEASE = check + `
if redis.call('HGET', KEYS[2], 'epoch') ~= ARGV[1] then return {'error', 'uncertain'} end
if redis.call('HGET', KEYS[2], 'general') ~= ARGV[2] or redis.call('HGET', KEYS[2], 'search') ~= ARGV[3] then return {'error', 'uncertain'} end
redis.call('HINCRBY', KEYS[1], 'general', -tonumber(ARGV[2]))
redis.call('HINCRBY', KEYS[1], 'search', -tonumber(ARGV[3]))
redis.call('DEL', KEYS[2])
return {'ok'}
`;
export const REBUILD = `
if redis.call('HGET', KEYS[1], 'epoch') ~= ARGV[1] or redis.call('HGET', KEYS[1], 'state') ~= 'blocked' then return {'error', 'uncertain'} end
redis.call('HSET', KEYS[1], 'general', ARGV[2], 'search', ARGV[3], 'state', 'ready', 'limit_general', ARGV[4], 'limit_search', ARGV[5], 'disabled_general', ARGV[6], 'disabled_search', ARGV[7])
redis.call('PEXPIREAT', KEYS[1], ARGV[8])
return {'ok'}
`;
export const FENCE = `
if tonumber(redis.call('HGET', KEYS[1], 'fence') or '-1') >= tonumber(ARGV[2]) then return {'error', 'uncertain'} end
redis.call('HSET', KEYS[1], 'epoch', ARGV[1], 'fence', ARGV[2], 'state', 'blocked')
return {'ok'}
`;
