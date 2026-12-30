#Requires -RunAsAdministrator
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [switch]$DedicatedExamPc
)

$ErrorActionPreference = 'Stop'
$namespace = 'root\standardcimv2\embedded'
$rules = @(
    'Alt+Tab', 'Alt+Shift+Tab', 'Alt+Esc', 'Alt+Shift+Esc', 'Alt+F4',
    'Win+Tab', 'Win+Ctrl+Left', 'Win+Ctrl+Right', 'Win+Ctrl+D', 'Win+Ctrl+F4',
    'Win+D', 'Win+M', 'Win+Shift+M', 'Win+R', 'Win+E', 'Win+I',
    'Ctrl+Esc', 'Ctrl+Shift+Esc', 'LWin', 'RWin'
)

$features = Get-WindowsOptionalFeature -Online -FeatureName Client-KeyboardFilter
if ($features.State -ne 'Enabled') {
    throw 'Enable Client-KeyboardFilter and restart Windows before applying this policy.'
}
$settings = Get-CimInstance -Namespace $namespace -ClassName WEKF_Settings
$adminExemption = $settings | Where-Object Name -eq 'DisableKeyboardFilterForAdministrators'
if (-not $adminExemption -or "$($adminExemption.Value)" -notin @('true', '1')) {
    throw 'Keep Keyboard Filter disabled for administrators before enabling exam shortcuts blocking.'
}

$predefined = @(Get-CimInstance -Namespace $namespace -ClassName WEKF_PredefinedKey)
$custom = @(Get-CimInstance -Namespace $namespace -ClassName WEKF_CustomKey)
foreach ($key in $rules) {
    $existing = @($predefined + $custom | Where-Object Id -eq $key)
    if ($existing) {
        foreach ($rule in $existing) {
            if (-not $rule.Enabled -and $PSCmdlet.ShouldProcess($key, 'Enable existing Keyboard Filter rule')) {
                Set-CimInstance -InputObject $rule -Property @{Enabled = $true} | Out-Null
            }
        }
        continue
    }
    if ($PSCmdlet.ShouldProcess($key, 'Add Keyboard Filter rule')) {
        $result = Invoke-CimMethod -Namespace $namespace -ClassName WEKF_CustomKey -MethodName Add -Arguments @{CustomKey = $key}
        if ($result.ReturnValue -ne 0) {
            throw "Keyboard Filter could not enable $key (error $($result.ReturnValue)). Review the applied rules before opening the exam session."
        }
    }
}
