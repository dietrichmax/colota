const mockCall = jest.fn()
jest.mock("react-native", () => ({
  NativeModules: {
    BackupServiceModule: {
      passwordStrength: (codes: number[]) => mockCall(codes),
      createBackup: (_uri: string, codes: number[]) => mockCall(codes),
      describeBackup: (_uri: string, codes: number[]) => mockCall(codes),
      restoreBackup: (_uri: string, codes: number[]) => mockCall(codes)
    }
  }
}))

import BackupService from "../BackupService"

// The codes are the only copy of the password that JS can clear.
describe.each([
  ["passwordStrength", () => BackupService.passwordStrength("pw")],
  ["createBackup", () => BackupService.createBackup("content://b", "pw")],
  ["describeBackup", () => BackupService.describeBackup("content://b", "pw")],
  ["restoreBackup", () => BackupService.restoreBackup("content://b", "pw")]
])("%s", (_name, call) => {
  it("keeps the password codes until native answers, then clears them", async () => {
    let answer = (_value?: unknown) => {}
    mockCall.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const running = call()
    const codes = mockCall.mock.lastCall![0]
    expect(codes).toEqual([112, 119])

    answer()
    await running
    expect(codes).toEqual([0, 0])
  })

  it("clears them after a failure too", async () => {
    mockCall.mockRejectedValueOnce(new Error("wrong password"))
    await expect(call()).rejects.toThrow("wrong password")
    expect(mockCall.mock.lastCall![0]).toEqual([0, 0])
  })
})
