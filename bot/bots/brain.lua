-- Обученная сеть: решает, в какого крипа и когда стрелять.
-- Веса лежат в brain_weights.lua, их создаёт train/export.js.
-- Признаки и порядок слоёв должны совпадать с train/sim.js и train/net.js.
local U = require( GetScriptDirectory() .. "/util" )
local W = require( GetScriptDirectory() .. "/brain_weights" )

local B = {}
local F, H, LOOK, w = W.features, W.hidden, W.look, W.weights
local OUT = ( F + 1 ) * H
local SCORE = OUT + ( 3 * H + 1 ) * H
local WAIT = SCORE + H + 1

local function clamp( v, lo, hi ) return math.max( lo, math.min( hi, v ) ) end

-- Кто сейчас бьёт target: когда следующий удар, как часто и насколько больно.
local function Attackers( target, creeps )
	local result = {}
	for _, creep in ipairs( creeps ) do
		if U.IsValid( creep ) and creep:GetAttackTarget() == target then
			local period = math.max( creep:GetSecondsPerAttack(), 0.1 )
			result[#result + 1] = {
				wait = clamp( creep:GetLastAttackTime() + period - GameTime(), 0, period ),
				period = period,
				damage = target:GetActualIncomingDamage( creep:GetAttackDamage(), DAMAGE_TYPE_PHYSICAL ),
			}
		end
	end
	return result
end

local function Predict( health, attackers, ahead )
	for _, a in ipairs( attackers ) do
		if ahead >= a.wait then
			health = health - a.damage * ( math.floor( ( ahead - a.wait ) / a.period ) + 1 )
		end
	end
	return health
end

local function Features( bot, creep, enemy, attackers, foes, own, rival )
	local damage = creep:GetActualIncomingDamage( bot:GetAttackDamage() - bot:GetBaseDamageVariance(), DAMAGE_TYPE_PHYSICAL )
	local health = creep:GetHealth()
	local land = bot:GetAttackPoint() + GetUnitToUnitDistance( bot, creep ) / math.max( bot:GetAttackProjectileSpeed(), 1 )
	local x = {}
	for _, ahead in ipairs( LOOK ) do
		x[#x + 1] = clamp( Predict( health, attackers, land + ahead ) / damage, -2, 12 ) / 4
	end
	x[#x + 1] = math.min( 14, health / damage ) / 4
	x[#x + 1] = health / math.max( 1, creep:GetMaxHealth() )
	x[#x + 1] = enemy and 1 or 0
	x[#x + 1] = land
	x[#x + 1] = health <= damage and 1 or 0
	x[#x + 1] = bot:GetSecondsPerAttack() / 2
	x[#x + 1] = foes / 5
	x[#x + 1] = own / 5
	x[#x + 1] = rival and 1 or 0
	return x
end

-- Сама сеть. rows: признаки крипов. Возвращает номер строки или nil (ждать).
function B.Forward( rows )
	local hidden, mean, max = {}, {}, {}
	for a = 1, H do mean[a], max[a] = 0, -1 end
	for i, x in ipairs( rows ) do
		hidden[i] = {}
		for a = 1, H do
			local p = ( a - 1 ) * ( F + 1 )
			local s = w[p + F + 1]
			for k = 1, F do s = s + w[p + k] * x[k] end
			s = U.Squash( s )
			hidden[i][a] = s
			mean[a] = mean[a] + s / #rows
			if s > max[a] then max[a] = s end
		end
	end
	local best, bestScore = nil, w[WAIT + 2 * H + 1]
	for a = 1, H do bestScore = bestScore + w[WAIT + a] * mean[a] + w[WAIT + H + a] * max[a] end
	for i in ipairs( rows ) do
		local score = w[SCORE + H + 1]
		for b = 1, H do
			local p = OUT + ( b - 1 ) * ( 3 * H + 1 )
			local s = w[p + 3 * H + 1]
			for a = 1, H do
				s = s + w[p + a] * hidden[i][a] + w[p + H + a] * mean[a] + w[p + 2 * H + a] * max[a]
			end
			score = score + w[SCORE + b] * U.Squash( s )
		end
		if score > bestScore then best, bestScore = i, score end
	end
	return best
end

-- В кого стрелять прямо сейчас: крип или nil (ждать).
function B.Choose( bot, enemyCreeps, allyCreeps, allowDeny )
	local units, rows = {}, {}
	local range = bot:GetAttackRange() + 50
	local rival = #U.Heroes( bot, 1400, true ) > 0
	local function Add( creeps, attackers, enemy )
		for _, creep in ipairs( creeps ) do
			if U.CanAttack( creep ) and GetUnitToUnitDistance( bot, creep ) <= range then
				units[#units + 1] = { creep = creep, enemy = enemy }
				rows[#rows + 1] = Features( bot, creep, enemy, Attackers( creep, attackers ), math.min( #enemyCreeps, 5 ), math.min( #allyCreeps, 5 ), rival )
			end
		end
	end
	Add( allyCreeps, enemyCreeps, false )
	Add( enemyCreeps, allyCreeps, true )
	if #rows == 0 then return nil end
	local best = B.Forward( rows )
	if best == nil then return nil end
	-- Игра разрешает бить своего крипа, только когда у него меньше половины здоровья.
	if not units[best].enemy and ( not allowDeny or U.HP( units[best].creep ) >= 0.5 ) then return nil end
	return units[best].creep
end

return B
