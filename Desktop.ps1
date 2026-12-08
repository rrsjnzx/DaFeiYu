# Connection settings for the installed chat. Launch.ps1 provides DPAPI storage.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form=[Windows.Forms.Form]::new()
$form.Icon=[Drawing.SystemIcons]::Application
$form.Text='大肥鱼 · 连接设置'
$form.StartPosition='CenterScreen'
$form.ClientSize=[Drawing.Size]::new(462,392)
$form.Font=[Drawing.Font]::new('Microsoft YaHei UI',10)
$form.FormBorderStyle='FixedDialog'
$form.MaximizeBox=$false
$label=[Windows.Forms.Label]::new()
$label.AutoSize=$true
$label.Location=[Drawing.Point]::new(15,12)
$label.Text=if([IO.File]::Exists($tokenFile)){'DeepSeek API Key（留空沿用已保存的密钥）'}else{'DeepSeek API Key（加密保存在此电脑）'}
$keyBox=[Windows.Forms.TextBox]::new()
$keyBox.UseSystemPasswordChar=$true
$keyBox.AccessibleName='DeepSeek API Key'
$keyBox.SetBounds(15,42,425,32)
$dsh=[Windows.Forms.Button]::new()
$dsh.Text='选择已有 DSH…'
$dsh.SetBounds(15,87,155,32)
$selection=@{path=$null}
$dsh.Add_Click({
    $picker=[Windows.Forms.FolderBrowserDialog]::new()
    $picker.Description='选择已有 DSH 安装目录'
    $picker.ShowNewFolderButton=$false
    try {if($picker.ShowDialog($form) -eq 'OK'){$selection.path=$picker.SelectedPath;$dsh.Text='已选 DSH 目录'}}
    finally {$picker.Dispose()}
})
$save=[Windows.Forms.Button]::new()
$save.Text='保存'
$save.SetBounds(347,343,94,33)
$share=[Windows.Forms.CheckBox]::new()
$share.Text='沿用这个 DSH 已安装的插件'
$share.Checked=$true
$share.SetBounds(183,87,260,32)
$roleLabel=[Windows.Forms.Label]::new();$roleLabel.Text='大肥鱼的 QQ 号';$roleLabel.SetBounds(15,133,205,23)
$role=[Windows.Forms.TextBox]::new();$role.SetBounds(15,160,201,28)
$ownerLabel=[Windows.Forms.Label]::new();$ownerLabel.Text='接收私聊的主人 QQ 号';$ownerLabel.SetBounds(238,133,205,23)
$owner=[Windows.Forms.TextBox]::new();$owner.SetBounds(238,160,201,28)
$bindingFile=Join-Path $private 'connections/qq-bindings.json'
$oldRole=''
if(Test-Path -LiteralPath $bindingFile){
    $binding=Get-Content -Raw -Encoding utf8 -LiteralPath $bindingFile | ConvertFrom-Json
    $role.Text=$oldRole=[string]$binding.role;$owner.Text=[string]$binding.owner
}
$appearance=[Windows.Forms.Button]::new()
$appearance.Text='导入个人 Live2D…';$appearance.SetBounds(15,225,171,33)
$appearance.Add_Click({
    $picker=[Windows.Forms.OpenFileDialog]::new()
    try{
        $picker.Title='选择从作者处取得的 DeepSeek-chan 原始模型';$picker.Filter='模型 ZIP|*.zip'
        if($picker.ShowDialog($form) -ne 'OK'){return};$zip=$picker.FileName
        $picker.Title='选择你从 Live2D SDK 取得的 Cubism Core';$picker.Filter='Cubism Core|live2dcubismcore.min.js'
        if($picker.ShowDialog($form) -ne 'OK'){return}
        & $nodeExe (Join-Path $release 'install-appearance.mjs') $zip $picker.FileName
        if($LASTEXITCODE -ne 0){throw '文件版本校验失败，请核对安装说明中的下载来源。'}
        $appearance.Text='已导入 · 保存后启用'
    }catch{[void][Windows.Forms.MessageBox]::Show($form,$_.Exception.Message,'个人模型')}
    finally{$picker.Dispose()}
})
$save.Add_Click({
    try {
        if($selection.path){
            $options=if($share.Checked){@('shared')}else{@('isolated')}
            & $nodeExe (Join-Path $release 'console.mjs') dsh link $selection.path @options
            if($LASTEXITCODE -ne 0){throw '所选目录不是可用的 DSH 安装。'}
        }
        if($role.Text -or $owner.Text -or $oldRole){
            & $nodeExe (Join-Path $release 'scripts/configure-qq.ts') $role.Text.Trim() $owner.Text.Trim()
            if($LASTEXITCODE -ne 0){throw 'QQ 绑定未保存，请核对角色和主人的两个不同账号。'}
        }
        if($keyBox.Text.Length){Save-ModelKey (ConvertTo-SecureString $keyBox.Text -AsPlainText -Force);$keyBox.Clear()}
        $form.DialogResult='OK'
        $form.Close()
    } catch {[void][Windows.Forms.MessageBox]::Show($form,$_.Exception.Message,'连接设置')}
})
$form.Controls.AddRange(@($label,$keyBox,$dsh,$save,$share,$roleLabel,$role,$ownerLabel,$owner,$appearance))
$form.AcceptButton=$save
try {if($form.ShowDialog() -eq 'OK'){exit 42};exit 0} finally {$form.Dispose()}
