--[[
  Lexs Hub key check  (Luau, for your Roblox script / loader)

  Paste this at the TOP of the script that your loader runs, BEFORE your key UI.
  It talks to your worker.js ( POST {API_URL}/redeem ), exactly as it is.

  What it does
    1. The Discord panel's "Get Script" button gives the buyer:
           script_key="LEXS-XXXXXX-XXXXXX-XXXXXX";
           loadstring(game:HttpGet("https://your-loader-url"))()
       so a global called  script_key  exists when your script starts.
    2. If script_key exists  -> the key is checked automatically and your key UI is SKIPPED.
    3. If there is no script_key -> it tries the key saved on this device from last time.
    4. If neither works -> you show YOUR key UI and call LexsKey.check(typedKey) when the user submits.
    5. A key that works is saved to  LexsHub/key.txt  so next time nothing has to be typed.

  Only change the two things marked  <-- CHANGE.
]]

local API_URL   = "https://YOUR-API-DOMAIN"   -- <-- CHANGE: public address of worker.js, no trailing "/"
local SAVE_FILE = "LexsHub/key.txt"           -- where the working key is remembered on the device

local HttpService = game:GetService("HttpService")
local Players     = game:GetService("Players")

local LexsKey = {}

-- Executors name their HTTP function differently; use whichever exists.
local function httpRequest(options)
	local fn = (syn and syn.request) or (http and http.request) or http_request or request or (fluxus and fluxus.request)
	if not fn then
		return nil, "your executor has no HTTP request function"
	end
	local ok, res = pcall(fn, options)
	if not ok then
		return nil, tostring(res)
	end
	return res
end

-- Hardware id sent to the server. gethwid() when the executor has it, otherwise Roblox's client id.
local function getHwid()
	local ok, id = pcall(function()
		if gethwid then
			return gethwid()
		end
		return game:GetService("RbxAnalyticsService"):GetClientId()
	end)
	if ok and id and tostring(id) ~= "" then
		return tostring(id)
	end
	return nil
end

-- The key put in front of the loader by the Discord panel ("Get Script").
function LexsKey.fromLoader()
	local key = (getgenv and getgenv().script_key) or _G.script_key or script_key
	if type(key) == "string" and key ~= "" then
		return key
	end
	return nil
end

function LexsKey.readSaved()
	if isfile and readfile and isfile(SAVE_FILE) then
		local ok, data = pcall(readfile, SAVE_FILE)
		if ok and data then
			local key = tostring(data):gsub("%s+", "")
			if key ~= "" then
				return key
			end
		end
	end
	return nil
end

function LexsKey.save(key)
	if not writefile then
		return
	end
	pcall(function()
		if makefolder and isfolder and not isfolder("LexsHub") then
			makefolder("LexsHub")
		end
		writefile(SAVE_FILE, key)
	end)
end

function LexsKey.forget()
	if delfile and isfile and isfile(SAVE_FILE) then
		pcall(delfile, SAVE_FILE)
	end
end

--[[
  Asks the server whether this key may run on this device.
  Returns  valid:boolean, message:string, body:table|nil
  body is only set when the server really answered (so you can tell "wrong key" from "no internet").
    body.status == "premium"  -> valid
    body.status == "kick"     -> HWID limit reached (body.reason == "HWID_LIMIT")
    body.status == "free"     -> key not found / expired
]]
function LexsKey.check(key)
	if type(key) ~= "string" or key == "" then
		return false, "no key given"
	end
	local hwid = getHwid()
	if not hwid then
		return false, "could not read your HWID"
	end

	local res, err = httpRequest({
		Url = API_URL .. "/redeem",
		Method = "POST",
		Headers = { ["Content-Type"] = "application/json" },
		Body = HttpService:JSONEncode({
			key = key,
			hwid = hwid,
			gameId = game.GameId,
			placeId = game.PlaceId,
			username = Players.LocalPlayer and Players.LocalPlayer.Name or "unknown",
		}),
	})
	if not res then
		return false, err
	end

	local decoded, body = pcall(function()
		return HttpService:JSONDecode(res.Body)
	end)
	if not decoded or type(body) ~= "table" then
		return false, "unexpected answer from the key server (HTTP " .. tostring(res.StatusCode) .. ")"
	end

	if body.status == "premium" then
		return true, body.message or "ok", body
	elseif body.status == "kick" then
		return false, "HWID limit reached. Press Reset HWID in the Discord panel, then run the script again.", body
	end
	return false, body.message or "invalid key", body
end

--------------------------------------------------------------------------------
-- HOW TO USE IT  (replace the two placeholder functions with your own code)
--------------------------------------------------------------------------------

local function RunPremium()
	-- <-- CHANGE: start your premium script here. Your key UI is not shown.
	print("[Lexs Hub] premium unlocked")
end

local function ShowMyKeyUI()
	-- <-- CHANGE: show YOUR key UI here. When the user presses submit, do:
	--
	--   local ok, msg = LexsKey.check(typedKey)
	--   if ok then
	--       LexsKey.save(typedKey)
	--       closeMyKeyUI()
	--       RunPremium()
	--   else
	--       showErrorInMyUI(msg)
	--   end
	print("[Lexs Hub] no valid key yet - show the key UI")
end

local key = LexsKey.fromLoader() or LexsKey.readSaved()
if key then
	local ok, msg, body = LexsKey.check(key)
	if ok then
		LexsKey.save(key)
		RunPremium()
		return
	end
	warn("[Lexs Hub] " .. tostring(msg))
	if body and body.status == "free" then
		LexsKey.forget() -- the saved key is wrong or expired, do not keep trying it
	end
end
ShowMyKeyUI()
